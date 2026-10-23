import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import { createRoutes } from "./routes";
import type { MediaStorageService } from "./routes/storage";
import { logger } from "./lib/logger";

export function createApp(storage?: MediaStorageService): Express {
  const app: Express = express();
  // Replit's preview/deployment proxy is the only trusted hop. This makes req.ip
  // use the proxy-provided client address without trusting arbitrary forwarded hops.
  app.set("trust proxy", 1);

  app.use(
    pinoHttp({
      logger,
      serializers: {
        req(req) {
          return {
            id: req.id,
            method: req.method,
            url: req.url?.split("?")[0],
          };
        },
        res(res) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
    }),
  );
  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use("/api", createRoutes(storage));
  return app;
}

export default createApp();
