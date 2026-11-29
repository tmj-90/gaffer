import type { Command } from "commander";

import { DispatchError } from "../../util/errors.js";
import { cliActor, printJson } from "../helpers.js";
import { open } from "../runtime.js";

/**
 * The factory's identity on the dashboard (its name, badge and colours).
 * `show` prints it (the name falls back to "Gaffer"); `set` updates any of the
 * name, badge short name and colours. Pass "" to clear a field. Presentation
 * only; every change is recorded as a `club.updated` event.
 * Contract names: the command is `club`, its flags `--kit-primary` /
 * `--kit-secondary` and its JSON field `club`, as the REST route `/api/club` is;
 * the words a person reads say factory, badge and colours.
 */
export function registerClub(program: Command): void {
  const club = program
    .command("club")
    .description(
      "The factory's identity shown on the dashboard: `show` prints it, `set` names it.",
    );

  club
    .command("show")
    .description('Print the factory identity (name defaults to "Gaffer")')
    .action((_opts, cmd) => {
      const wg = open(cmd.optsWithGlobals());
      try {
        printJson({ ok: true, club: wg.getClub() });
      } finally {
        wg.db.close();
      }
    });

  club
    .command("set")
    .description('Set the factory name, badge short name and/or colours ("" clears a field)')
    .option("--name <name>", "factory name (≤ 60 chars)")
    .option("--short <short>", "badge short name (1–4 letters/digits)")
    .option("--kit-primary <hex>", "first colour, e.g. #1d4ed8")
    .option("--kit-secondary <hex>", "second colour, e.g. #ffffff")
    .action(
      (
        opts: { name?: string; short?: string; kitPrimary?: string; kitSecondary?: string },
        cmd,
      ) => {
        if (
          opts.name === undefined &&
          opts.short === undefined &&
          opts.kitPrimary === undefined &&
          opts.kitSecondary === undefined
        ) {
          throw new DispatchError(
            "VALIDATION_ERROR",
            "Nothing to set: pass --name, --short, --kit-primary and/or --kit-secondary.",
          );
        }
        const wg = open(cmd.optsWithGlobals());
        try {
          const res = wg.updateClub(
            {
              name: opts.name,
              short_name: opts.short,
              kit_primary: opts.kitPrimary,
              kit_secondary: opts.kitSecondary,
            },
            cliActor(),
          );
          printJson({ ok: true, ...res });
        } finally {
          wg.db.close();
        }
      },
    );
}
