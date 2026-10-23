import { Router } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import productsRouter from "./products";
import timeslotsRouter from "./timeslots";
import ordersRouter from "./orders";
import executivesRouter from "./executives";
import reportsRouter from "./reports";
import uploadRouter from "./upload";
import storageRouter from "./storage";
import contentRouter from "./content";
import notificationsRouter from "./notifications";

const router = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(productsRouter);
router.use(timeslotsRouter);
router.use(ordersRouter);
router.use(executivesRouter);
router.use(reportsRouter);
router.use(storageRouter);
router.use(uploadRouter);
router.use(contentRouter);
router.use(notificationsRouter);

export default router;
