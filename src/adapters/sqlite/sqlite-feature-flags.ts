import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Clock, FeatureFlagStore } from "../../application/ports/index.ts";
import { FeatureFlagName } from "../../domain/review/index.ts";

const FlagRow = z.object({ name: z.string(), enabled: z.number() });

/** The switched flags. A row whose flag is gone from the code is ignored. */
export const createSqliteFeatureFlags = (db: DatabaseSync, clock: Clock): FeatureFlagStore => {
  const selectAll = db.prepare("SELECT name, enabled FROM feature_flags");
  const upsert = db.prepare(
    `INSERT INTO feature_flags (name, enabled, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (name) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
  );
  return {
    async switched() {
      return new Map(
        selectAll.all().flatMap((row) => {
          const { name, enabled } = FlagRow.parse(row);
          const flag = FeatureFlagName.safeParse(name);
          return flag.success ? [[flag.data, enabled === 1] as const] : [];
        }),
      );
    },
    async set(flag, enabled) {
      upsert.run(flag, enabled ? 1 : 0, clock.now());
    },
  };
};
