import type { Env } from "./env";
import { errorResponse } from "./http";
import { handleApi } from "./routes";
import { handleAssistant } from "./assistant";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (
        url.pathname === "/api/mcp" ||
        url.pathname === "/api/assistant" ||
        url.pathname.startsWith("/api/assistant/")
      ) {
        return await handleAssistant(request, env, url);
      }
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env);
      }

      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return new Response("Not found", { status: 404 });
    } catch (error) {
      return errorResponse(error);
    }
  },
};
