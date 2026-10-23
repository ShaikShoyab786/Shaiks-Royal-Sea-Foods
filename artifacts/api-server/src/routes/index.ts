import { Router } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import productsRouter from "./products";
import timeslotsRouter from "./timeslots";
import ordersRouter from "./orders";
import executivesRouter from "./executives";
import reportsRouter from "./reports";
import uploadRouter from "./upload";
import contentRouter from "./content";
import notificationsRouter from "./notifications";
import type { MediaStorageService } from "./storage";
import { createStorageRouter } from "./storage";

export function createRoutes(storage?: MediaStorageService) {
  const router = Router();

  router.use(healthRouter);
  router.use(authRouter);
  router.use(productsRouter);
  router.use(timeslotsRouter);
  router.use(ordersRouter);
  router.use(executivesRouter);
  router.use(reportsRouter);
  router.use(createStorageRouter(storage));
  router.use(uploadRouter);
  router.use(contentRouter);
  router.use(notificationsRouter);

  return router;
}

export default createRoutes();
