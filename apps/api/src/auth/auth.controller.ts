import {
  type AuthTokensResponse,
  type AuthUserDto,
  type LoginRequest,
  loginRequestSchema,
  type RefreshRequest,
  refreshRequestSchema,
} from "@finops/shared";
import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import { AuthService } from "./auth.service.js";
import { CurrentUser } from "./decorators.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign in with email and password (returns JWT access + refresh pair)" })
  async login(@Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest): Promise<AuthTokensResponse> {
    return this.authService.login(body);
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate single-use refresh token stored in Redis" })
  async refresh(@Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest): Promise<AuthTokensResponse> {
    return this.authService.refresh(body);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke active refresh token in Redis" })
  async logout(@Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest): Promise<{ ok: true }> {
    return this.authService.logout(body);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get authenticated user profile and workspace memberships" })
  me(@CurrentUser() user: AuthUserDto): AuthUserDto {
    return user;
  }
}
