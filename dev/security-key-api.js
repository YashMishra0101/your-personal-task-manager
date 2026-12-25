import { Buffer } from "node:buffer";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

export function securityKeyApi() {
  return {
    name: "local-security-key-api",
    apply: "serve",
    async configureServer(server) {
      const envPath = resolve(server.config.root, ".env");
      const localEnv = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
      const env = { ...process.env, ...localEnv };

      const { verifySecurityKey } = await import("../api/verify-security-key.js");
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split("?")[0] !== "/api/verify-security-key") return next();

        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "application/json");
        const response = {
          setHeader: (name, value) => res.setHeader(name, value),
          status(code) {
            res.statusCode = code;
            return this;
          },
          json(data) { res.end(JSON.stringify(data)); },
        };

        if (req.method === "POST") {
          const chunks = [];
          let length = 0;
          try {
            for await (const chunk of req.iterator({ destroyOnReturn: false })) {
              length += chunk.length;
              if (length > 8192) {
                req.resume();
                return response.status(413).json({ error: "Request is too large." });
              }
              chunks.push(chunk);
            }
            req.body = length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
          } catch {
            return response.status(400).json({ error: "Invalid JSON request." });
          }
        }
        return verifySecurityKey(req, response, env);
      });
    },
  };
}
