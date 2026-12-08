import { Controller, Get } from "@nestjs/common";

@Controller("health")
export class HealthController {
  @Get()
  getHealth() {
    return {
      status: "ok",
      service: "finops-copilot-api",
      llmMode: process.env.LLM_MODE ?? "demo",
      timestamp: new Date().toISOString(),
    };
  }
}
