import express from "express";

import { getPage, getPages } from "@/controllers/page.controller";

export const pageRouter = express.Router();

pageRouter.get("/", getPages);
pageRouter.get("/:id", getPage);
