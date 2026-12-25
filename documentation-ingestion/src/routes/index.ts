import express from "express";

import { pageRouter } from "@/routes/page.route";
import { productRouter } from "@/routes/product.route";
import { searchRouter } from "@/routes/search.route";
import { sourceRouter } from "@/routes/source.route";

export const apiRouter = express.Router();

apiRouter.use("/products", productRouter);
apiRouter.use("/pages", pageRouter);
apiRouter.use("/search", searchRouter);
apiRouter.use("/sources", sourceRouter);
