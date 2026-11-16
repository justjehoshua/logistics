import { describe, it, expect } from "vitest";
import {
  SHIPMENT_STATUSES,
  TRANSITIONS,
  statusesThatCanMoveTo,
} from "../../src/modules/shipments/shipments.constants.js";

describe("shipment status transitions", () => {
  it("delivered and cancelled are final", () => {
    expect(TRANSITIONS.delivered).toEqual([]);
    expect(TRANSITIONS.cancelled).toEqual([]);
  });

  it("only pending and assigned can be cancelled", () => {
    expect(statusesThatCanMoveTo("cancelled").sort()).toEqual([
      "assigned",
      "pending",
    ]);
  });

  it("delivered is only reachable from in_transit", () => {
    expect(statusesThatCanMoveTo("delivered")).toEqual(["in_transit"]);
  });

  it("picked_up is only reachable from assigned", () => {
    expect(statusesThatCanMoveTo("picked_up")).toEqual(["assigned"]);
  });

  it("nothing moves back to pending", () => {
    expect(statusesThatCanMoveTo("pending")).toEqual([]);
  });

  it("no status moves to itself", () => {
    for (const status of SHIPMENT_STATUSES) {
      expect(TRANSITIONS[status]).not.toContain(status);
    }
  });
});
