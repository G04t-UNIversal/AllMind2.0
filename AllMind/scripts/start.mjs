// This personal application handles local sign-in credentials, so keep its
// production listener on the loopback interface regardless of shell defaults.
process.env.NITRO_HOST = "127.0.0.1";
process.env.HOST = "127.0.0.1";
process.env.NITRO_PORT = "3000";
process.env.PORT = "3000";

try {
  await import("../.output/server/index.mjs");
  startPreviewAlias();
} catch (error) {
  if (
    error?.code === "ERR_MODULE_NOT_FOUND" &&
    String(error.message).includes(".output/server/index.mjs")
  ) {
    console.error("Build AllMind first with npm run build, then run npm start.");
    process.exitCode = 1;
  } else {
    throw error;
  }
}
import { startPreviewAlias } from "./preview-alias.mjs";
