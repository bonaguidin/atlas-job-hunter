// The targeting tests run against: a frozen copy of the sample profile.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { Targeting } from "../src/config";

export const targeting = parse(readFileSync("test/fixtures/profile/targeting.yaml", "utf8")) as Targeting;
