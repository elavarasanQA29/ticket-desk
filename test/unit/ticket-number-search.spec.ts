import { expect, test } from "@playwright/test";
import { parseTicketNumber } from "../../src/server/lib/permissions";

test("parseTicketNumber reads a bare ticket number typed in search", () => {
  expect(parseTicketNumber("70")).toBe(70);
  expect(parseTicketNumber(" #70 ")).toBe(70);
  expect(parseTicketNumber("WEB-70")).toBeNull();
  expect(parseTicketNumber("70a")).toBeNull();
  expect(parseTicketNumber("7 0")).toBeNull();
  expect(parseTicketNumber("1234567890")).toBeNull();
  expect(parseTicketNumber("")).toBeNull();
});
