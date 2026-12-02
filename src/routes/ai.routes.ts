import { Router } from "express";
import { chatWithAI } from "../controllers/ai.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = Router();

router.post("/chat", rateLimit("ai-chat", 20, 15 * 60 * 1000), authenticate, chatWithAI);

export default router;