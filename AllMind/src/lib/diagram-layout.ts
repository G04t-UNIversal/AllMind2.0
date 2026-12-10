export interface DiagramLayoutNode {
  id: string;
}

export interface DiagramLayoutEdge {
  from: string;
  to: string;
}

export interface DiagramPosition {
  x: number;
  y: number;
  rank: number;
}

export interface DiagramLayout {
  positions: Map<string, DiagramPosition>;
  width: number;
  height: number;
  backEdgeCount: number;
  longEdgeCount: number;
}

const NODE_WIDTH = 196;
const NODE_HEIGHT = 82;
const H_GAP = 86;
const V_GAP = 44;
const MARGIN = 36;

/** Lay out a small directed diagram by strongly connected layers, not array order. */
export function layoutDiagram(
  inputNodes: DiagramLayoutNode[],
  inputEdges: DiagramLayoutEdge[],
): DiagramLayout {
  const nodes = [...new Map(inputNodes.map((node) => [node.id, node])).values()];
  const positions = new Map<string, DiagramPosition>();
  if (!nodes.length) return { positions, width: 0, height: 0, backEdgeCount: 0, longEdgeCount: 0 };

  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const adjacency = new Map(nodes.map((node) => [node.id, [] as string[]]));
  const edges = inputEdges.filter(
    (edge) => edge.from !== edge.to && adjacency.has(edge.from) && adjacency.has(edge.to),
  );
  for (const edge of edges) adjacency.get(edge.from)!.push(edge.to);

  // Tarjan's algorithm collapses cycles into one layer so cyclic arrows remain
  // renderable without sending nodes into ever-deeper columns.
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const visit = (id: string) => {
    indices.set(id, nextIndex);
    low.set(id, nextIndex++);
    stack.push(id);
    onStack.add(id);
    for (const target of adjacency.get(id) ?? []) {
      if (!indices.has(target)) {
        visit(target);
        low.set(id, Math.min(low.get(id)!, low.get(target)!));
      } else if (onStack.has(target)) low.set(id, Math.min(low.get(id)!, indices.get(target)!));
    }
    if (low.get(id) !== indices.get(id)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== id);
    component.sort((a, b) => order.get(a)! - order.get(b)!);
    components.push(component);
  };
  for (const node of nodes) if (!indices.has(node.id)) visit(node.id);

  const componentOf = new Map<string, number>();
  components.forEach((component, index) => component.forEach((id) => componentOf.set(id, index)));
  const componentOrder = components.map((component) =>
    Math.min(...component.map((id) => order.get(id)!)),
  );
  const outgoing = components.map(() => new Set<number>());
  const incoming = components.map(() => new Set<number>());
  for (const edge of edges) {
    const source = componentOf.get(edge.from)!;
    const target = componentOf.get(edge.to)!;
    if (source !== target) {
      outgoing[source]!.add(target);
      incoming[target]!.add(source);
    }
  }

  const indegree = incoming.map((parents) => parents.size);
  const ranks = components.map(() => 0);
  const ready = components
    .map((_, index) => index)
    .filter((index) => indegree[index] === 0)
    .sort((a, b) => componentOrder[a]! - componentOrder[b]!);
  const topological: number[] = [];
  while (ready.length) {
    const current = ready.shift()!;
    topological.push(current);
    for (const target of outgoing[current]!) {
      ranks[target] = Math.max(ranks[target]!, ranks[current]! + 1);
      indegree[target]!--;
      if (indegree[target] === 0) {
        ready.push(target);
        ready.sort((a, b) => componentOrder[a]! - componentOrder[b]!);
      }
    }
  }

  const layers = new Map<number, number[]>();
  for (const component of topological) {
    const rank = ranks[component]!;
    const layer = layers.get(rank) ?? [];
    layer.push(component);
    layers.set(rank, layer);
  }
  const maxRank = Math.max(...layers.keys());
  const layerOrder = (rank: number) => layers.get(rank) ?? [];
  const slot = new Map<number, number>();
  for (let rank = 0; rank <= maxRank; rank++) {
    const layer = layerOrder(rank);
    if (rank > 0) {
      const previousSlots = new Map(layerOrder(rank - 1).map((id, index) => [id, index]));
      layer.sort((a, b) => {
        const average = (id: number) => {
          const parents = [...incoming[id]!]
            .map((parent) => previousSlots.get(parent))
            .filter((value): value is number => value !== undefined);
          return parents.length
            ? parents.reduce((sum, value) => sum + value, 0) / parents.length
            : Infinity;
        };
        return average(a) - average(b) || componentOrder[a]! - componentOrder[b]!;
      });
    }
    layer.forEach((component, index) => slot.set(component, index));
  }
  for (let rank = maxRank - 1; rank >= 0; rank--) {
    const layer = layerOrder(rank);
    const nextSlots = new Map(layerOrder(rank + 1).map((id, index) => [id, index]));
    layer.sort((a, b) => {
      const average = (id: number) => {
        const children = [...outgoing[id]!]
          .map((child) => nextSlots.get(child))
          .filter((value): value is number => value !== undefined);
        return children.length
          ? children.reduce((sum, value) => sum + value, 0) / children.length
          : Infinity;
      };
      return average(a) - average(b) || componentOrder[a]! - componentOrder[b]!;
    });
    layer.forEach((component, index) => slot.set(component, index));
  }

  const rows = new Map<number, number>();
  for (const component of components) {
    const rank = ranks[componentOf.get(component[0]!)!]!;
    rows.set(rank, (rows.get(rank) ?? 0) + component.length);
  }
  const maxRows = Math.max(...rows.values());
  for (let rank = 0; rank <= maxRank; rank++) {
    const layer = layerOrder(rank);
    const rowCount = rows.get(rank) ?? 0;
    let row = Math.floor((maxRows - rowCount) / 2);
    for (const component of layer) {
      for (const id of components[component]!) {
        positions.set(id, {
          x: MARGIN + rank * (NODE_WIDTH + H_GAP),
          y: MARGIN + row * (NODE_HEIGHT + V_GAP),
          rank,
        });
        row++;
      }
    }
  }

  const rankOf = (id: string) => positions.get(id)?.rank ?? 0;
  const backEdgeCount = edges.filter((edge) => rankOf(edge.from) >= rankOf(edge.to)).length;
  const longEdgeCount = edges.filter((edge) => rankOf(edge.to) - rankOf(edge.from) > 1).length;
  const columnsWidth = MARGIN * 2 + maxRank * (NODE_WIDTH + H_GAP) + NODE_WIDTH;
  const width = columnsWidth + (backEdgeCount ? 36 + backEdgeCount * 18 : 0);
  const topPad = MARGIN + (longEdgeCount ? 28 + longEdgeCount * 14 : 0);
  const height = topPad + maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * V_GAP + MARGIN;
  return { positions, width, height, backEdgeCount, longEdgeCount };
}

export const diagramNodeSize = { width: NODE_WIDTH, height: NODE_HEIGHT };
