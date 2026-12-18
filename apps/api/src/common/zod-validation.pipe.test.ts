import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ZodValidationPipe } from "./zod-validation.pipe.js";

describe("ZodValidationPipe", () => {
  const schema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    filter: z.object({
      email: z.string().email(),
    }),
  });

  it("parses and returns transformed valid payloads", () => {
    const pipe = new ZodValidationPipe(schema);

    const parsed = pipe.transform({
      page: "3",
      filter: { email: "analyst@finops.dev" },
    });

    expect(parsed).toEqual({
      page: 3,
      filter: { email: "analyst@finops.dev" },
    });
  });

  it("throws BadRequestException with structured validation issues on ZodError", () => {
    const pipe = new ZodValidationPipe(schema);

    let thrown: unknown;
    try {
      pipe.transform({
        page: 0,
        filter: { email: "not-an-email" },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BadRequestException);
    const response = (thrown as BadRequestException).getResponse() as {
      message: string;
      issues: Array<{ path: string; message: string }>;
    };
    expect(response.message).toBe("Validation failed");
    expect(response.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "page" }),
        expect.objectContaining({ path: "filter.email" }),
      ]),
    );
  });
});
