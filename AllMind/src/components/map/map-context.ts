import { createContext, useContext } from "react";

export interface MapActions {
  busy: boolean;
  selectionCount?: number;
  locateConcept?: (label: string) => void;
  conceptExists?: (label: string) => boolean;
  openCard?: (id: string) => void;
  selectedId: string | null;
  editingId: string | null;
  setEditing: (id: string | null) => void;
  rename: (id: string, label: string) => void;
  renameImage: (id: string, caption: string) => void;
  addChild: (id: string) => void;
  toggleCollapse: (id: string) => void;
  remove: (id: string) => void;
  accept: (id: string) => void;
  askAbout: (id: string) => void;
  answer: (text: string) => void;
  explain: () => void;
  dismiss: () => void;
  freeAsk: (text: string) => void;
  resume: () => void;
  closeFree: () => void;
  /** fold/unfold the on-canvas tutor box */
  toggleBoxFold: () => void;
  placeCard: (id: string, pos?: { x: number; y: number }) => void;
  unplaceCard: (id: string) => void;
  toggleCardFold: (id: string) => void;
  deleteCard: (id: string) => void;
  importPicture: (conceptId: string) => void;
  askImage: (imageId: string) => void;
  detachImage: (imageId: string) => void;
}

export const MapCtx = createContext<MapActions | null>(null);
export const useMap = () => {
  const c = useContext(MapCtx);
  if (!c) throw new Error("MapCtx missing");
  return c;
};
