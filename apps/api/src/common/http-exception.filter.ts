import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { type Request, type Response } from "express";

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    if (response.headersSent) {
      return;
    }

    const requestIdHeader = request.headers["x-request-id"];
    const requestId = typeof requestIdHeader === "string" && requestIdHeader.length > 0 ? requestIdHeader : undefined;
    const isProduction = process.env.NODE_ENV === "production";
    const timestamp = new Date().toISOString();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (status >= 500) {
        this.logger.error(
          `[${requestId ?? "no-req-id"}] ${request.method} ${request.originalUrl} -> ${status}: ${exception.message}`,
          exception.stack,
        );
      }

      if (typeof rawResponse === "object" && rawResponse !== null) {
        const record = { ...(rawResponse as Record<string, unknown>) };
        delete record.stack;

        if (isProduction && status >= 500) {
          response.status(status).json({
            statusCode: status,
            error: "Internal Server Error",
            message: "Internal server error",
            ...(requestId ? { requestId } : {}),
            timestamp,
          });
          return;
        }

        response.status(status).json({
          statusCode: status,
          ...record,
          ...(requestId ? { requestId } : {}),
          timestamp,
        });
        return;
      }

      response.status(status).json({
        statusCode: status,
        message: isProduction && status >= 500 ? "Internal server error" : String(rawResponse),
        ...(requestId ? { requestId } : {}),
        timestamp,
      });
      return;
    }

    const errMessage = exception instanceof Error ? exception.message : String(exception);
    const errStack = exception instanceof Error ? exception.stack : undefined;
    this.logger.error(
      `[${requestId ?? "no-req-id"}] Unhandled exception on ${request.method} ${request.originalUrl}: ${errMessage}`,
      errStack,
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: "Internal Server Error",
      message: isProduction ? "Internal server error" : errMessage || "Internal server error",
      ...(requestId ? { requestId } : {}),
      timestamp,
    });
  }
}
