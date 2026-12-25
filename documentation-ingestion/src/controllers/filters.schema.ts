import { z } from "zod";

export const FiltersSchema = z.object({
  audience: z.string().optional(),
  product: z.string().optional(),
  provider: z.string().optional(),
  source: z.string().optional(),
});
