import { Router } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import { createProductsRouter } from "./products";
import timeslotsRouter from "./timeslots";
import ordersRouter from "./orders";
import paymentsRouter from "./payments";
import executivesRouter from "./executives";
import reportsRouter from "./reports";
import manualSalesRouter from "./manualSales";
import uploadRouter from "./upload";
import { createContentRouter } from "./content";
import { createNotificationsRouter } from "./notifications";
import type { MediaStorageService } from "./storage";
import { createStorageRouter } from "./storage";
import savedAddressesRouter from "./savedAddresses";
import couponsRouter from "./coupons";
import liveStockRouter from "./liveStock";

export function createRoutes(storage?: MediaStorageService) {
  const router = Router();

  router.use(healthRouter);
  router.use(authRouter);
  router.use(savedAddressesRouter);
  router.use(couponsRouter);
  router.use(liveStockRouter);
  router.use(createProductsRouter(storage));
  router.use(timeslotsRouter);
  router.use(ordersRouter);
  router.use(paymentsRouter);
  router.use(executivesRouter);
  router.use(reportsRouter);
  router.use(manualSalesRouter);
  router.use(createStorageRouter(storage));
  router.use(uploadRouter);
  router.use(createContentRouter(storage));
  router.use(createNotificationsRouter(storage));

  return router;
}

export default createRoutes();
