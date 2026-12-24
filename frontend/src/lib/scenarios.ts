import type { CustomScenario, Operation, Scenario } from "../api";

/** A custom scenario in the shape the run form and library use. Its saved inputs become the defaults. */
export function customToScenario(c: CustomScenario, operations: Operation[]): Scenario {
  const op = operations.find((o) => o.key === c.operation);
  return {
    key: c.key,
    title: c.name,
    category: c.category,
    severity: c.severity,
    summary: c.description,
    description: c.purpose,
    expected_error: c.expected_outcome === "success" ? null : c.expected_outcome,
    expected_message: c.expected_message || null,
    params: (op?.params ?? []).map((p) => ({ ...p, default: c.config[p.name] ?? p.default })),
    tags: ["custom", c.operation],
    target: "odoo-17",
    source: "custom",
    operation: c.operation,
  };
}

/** Built-in scenarios that a registered operation can express, and the inputs they have in common. */
export const STARTING_POINTS: Record<string, { operation: string; params: string[] }> = {
  validation_error: { operation: "quantity_constraint", params: ["quantity"] },
  unique_constraint: { operation: "unique_constraint", params: ["reference"] },
  access_error: { operation: "access_check", params: [] },
  missing_record: { operation: "record_exists", params: ["record_id"] },
  user_error: { operation: "confirm_document", params: [] },
  zero_division: { operation: "unit_price_calculation", params: [] },
  key_error: { operation: "config_lookup", params: ["currency"] },
  slow_operation: { operation: "slow_operation", params: ["sleep_seconds", "client_timeout"] },
};
