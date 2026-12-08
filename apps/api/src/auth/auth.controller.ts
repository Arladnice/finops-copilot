import {
  type AuthTokensResponse,
  type AuthUserDto,
  type LoginRequest,
  loginRequestSchema,
  type RefreshRequest,
  refreshRequestSchema,
} from "@finops/shared";
import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";

import { AuthService } from "./auth.service.js";
import { CurrentUser } from "./decorators.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(@Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest): Promise<AuthTokensResponse> {
    return this.authService.login(body);
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(@Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest): Promise<AuthTokensResponse> {
    return this.authService.refresh(body);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  async logout(@Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest): Promise<{ ok: true }> {
    return this.authService.logout(body);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUserDto): AuthUserDto {
    return user;
  }
}
