import type { Request, Response } from "express";
import { generateAIResponse } from "../services/ai.service.js";

export const chatWithAI = async (
  req: Request,
  res: Response
) => {
  try {
    const { question } = req.body;

    if (typeof question !== "string" || !question.trim()) {
      return res.status(400).json({
        success: false,
        message: "Question is required",
      });
    }
    console.log('question====>>', question)
    const answer = await generateAIResponse(question);
     
    return res.status(200).json({
      success: true,
      answer,
    });

  } catch (error) {
    console.error("AI Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to generate AI response",
    });
  }
};