import { ChatGptError } from "./chatgpt.server";

function inferenceError(code: unknown, status = 502, hasImages = false): ChatGptError {
  if (
    hasImages &&
    (status === 400 ||
      [
        "unsupported_image",
        "invalid_image",
        "invalid_image_format",
        "image_too_large",
        "unsupported_image_input",
        "subscription_sharing_unsupported_capability",
      ].includes(String(code)))
  ) {
    return new ChatGptError(
      400,
      "image_unavailable",
      "ChatGPT could not read the attached images with this model. Choose another available model or describe the image in text. Your question and attachments are saved.",
    );
  }
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return new ChatGptError(
        429,
        String(code),
        "ChatGPT usage for AllMind has reached a limit. Check app limits and usage in ChatGPT settings, then try again when available.",
      );
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return new ChatGptError(
        503,
        String(code),
        "ChatGPT cannot check plan usage right now. Your connection is saved; please try again later.",
      );
    case "subscription_sharing_user_not_eligible":
      return new ChatGptError(
        403,
        String(code),
        "ChatGPT plan usage is unavailable for the selected account or workspace. Check eligibility and permissions in ChatGPT.",
      );
    case "subscription_sharing_unsupported_capability":
      return new ChatGptError(
        400,
        String(code),
        "This model cannot complete the tutor request with your ChatGPT plan. Choose another model.",
      );
    case "model_not_found":
    case "model_not_available":
      return new ChatGptError(
        400,
        String(code),
        "This model is unavailable for your account. Choose another model in the ChatGPT connection panel.",
      );
    case "invalid_api_key":
    case "invalid_token":
    case "subscription_sharing_invalid_user":
      return new ChatGptError(
        401,
        String(code),
        "Your ChatGPT connection has expired. Connect again to continue.",
      );
    default:
      if (status === 429)
        return new ChatGptError(
          429,
          "rate_limit",
          "ChatGPT is receiving too many requests. Wait a moment, then try again.",
        );
      if (status === 401)
        return new ChatGptError(
          401,
          "connection_expired",
          "Your ChatGPT connection has expired. Connect again to continue.",
        );
      if (status === 403)
        return new ChatGptError(
          403,
          "plan_unavailable",
          "ChatGPT did not allow this request. Check your plan and app permissions.",
        );
      return new ChatGptError(
        status,
        "inference_failed",
        "The tutor could not finish its reply. Please try again.",
      );
  }
}

/** A partial answer is never applied: subscription failures can arrive after text. */
export async function readChatGptTutorResponse(
  response: Response,
  options: { hasImages?: boolean } = {},
): Promise<string> {
  if (!response.ok) {
    let code: unknown;
    try {
      const body = await response.json();
      code = body?.error?.code;
    } catch {
      /* The upstream error body is never shown or logged. */
    }
    throw inferenceError(code, response.status, options.hasImages);
  }
  // Some local network layers omit Content-Type. Validate the event stream and
  // its completed event rather than rejecting an otherwise valid response.
  if (!response.body) {
    throw new ChatGptError(
      502,
      "invalid_stream",
      "ChatGPT returned an unreadable reply. Please try again.",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let completed = false;
  let receivedBytes = 0;

  const consume = (block: string) => {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    const event = JSON.parse(data);
    if (event.type === "response.output_text.delta" && typeof event.delta === "string")
      text += event.delta;
    if (event.type === "response.failed" || event.type === "error")
      throw inferenceError(
        event.response?.error?.code ?? event.error?.code ?? event.code,
        502,
        options.hasImages,
      );
    if (event.type === "response.incomplete")
      throw new ChatGptError(
        502,
        "incomplete_reply",
        "The tutor's reply was cut short. Please try again.",
      );
    if (event.type === "response.completed") {
      if (event.response?.status && event.response.status !== "completed")
        throw inferenceError(event.response?.error?.code, 502, options.hasImages);
      const finalText = event.response?.output
        ?.filter((item: { type?: string }) => item.type === "message")
        .flatMap((item: { content?: { type?: string; text?: string }[] }) => item.content ?? [])
        .filter((item: { type?: string }) => item.type === "output_text")
        .map((item: { text?: string }) => item.text ?? "")
        .join("");
      if (typeof finalText === "string" && finalText) text = finalText;
      completed = true;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      receivedBytes += value.byteLength;
      if (receivedBytes > 2_000_000)
        throw new ChatGptError(
          502,
          "reply_too_large",
          "The tutor's reply was too long. Please try a narrower question.",
        );
      buffer += decoder.decode(value, { stream: true });
      // Normalize after concatenation so CR/LF pairs split across chunks work.
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        consume(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
      }
    }
    if (buffer.trim()) consume(buffer);
    if (!completed || !text.trim())
      throw new ChatGptError(
        502,
        "interrupted_reply",
        "The tutor's reply was interrupted. Please try again.",
      );
    return text;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
