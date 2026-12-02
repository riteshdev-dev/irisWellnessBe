import type { Request, Response } from "express";
import { generateAIResponse } from "../services/ai.service.js";
import { AppError } from "../utils/AppError.js";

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
    const answer = await generateAIResponse(question);
     
    return res.status(200).json({
      success: true,
      answer,
    });

  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    console.error(error instanceof Error ? error.message : "AI request failed");
    return res.status(500).json({
      success: false,
      message: "Failed to generate AI response",
    });
  }
};