import { errorText, ValidationError } from "../../../errors";
import { addDays, PERSON_NAME, startOfZonedDay, zonedDay } from "../../../format";
import type { FixtureModuleHooks } from "../hooks";

export const eventsHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    for (const field of ["Start_DateTime", "End_DateTime"]) {
      if (typeof fields[field] !== "string" || !fields[field])
        throw new ValidationError(
          { [field]: [errorText("requiredField", "This field is required.")] },
          undefined,
          "mandatory",
        );
    }
    if (Date.parse(String(fields.End_DateTime)) < Date.parse(String(fields.Start_DateTime)))
      throw new ValidationError({
        End_DateTime: [errorText("endBeforeStart", "End must not precede start.")],
      });
    if (fields.All_day === true) {
      // Stored as the day itself in UTC. An entry that carries a clock is a moment of the zone.
      const day = (field: "Start_DateTime" | "End_DateTime") => {
        const at = new Date(String(fields[field]));
        const iso = at.toISOString();
        const wasMoment = !!previous && previous.All_day !== true && !(field in input);
        return !wasMoment && /T(?:00:00:00|23:59:59)/.test(iso)
          ? iso.slice(0, 10)
          : zonedDay(at, ctx.timeZone ?? "UTC");
      };
      const [start, end] = [day("Start_DateTime"), day("End_DateTime")];
      fields.Start_DateTime = `${start}T00:00:00.000Z`;
      fields.End_DateTime = `${end}T23:59:59.000Z`;
    } else if (previous?.All_day === true) {
      // All day cleared on its own: the same day, from its first to its last minute in the zone.
      const zone = ctx.timeZone ?? "UTC";
      const day = (field: string) => String(fields[field]).slice(0, 10);
      if (!("Start_DateTime" in input))
        fields.Start_DateTime = new Date(
          startOfZonedDay(day("Start_DateTime"), zone),
        ).toISOString();
      if (!("End_DateTime" in input))
        fields.End_DateTime = new Date(
          startOfZonedDay(addDays(day("End_DateTime"), 1), zone) - 60_000,
        ).toISOString();
    }
    const participants = fields.Participants;
    if (participants === null) return;
    const fail = (): never => {
      throw new ValidationError({
        Participants: [errorText("chooseParticipants", "Choose up to 50 valid participants.")],
      });
    };
    if (!Array.isArray(participants) || participants.length > 50) fail();
    fields.Participants = (participants as unknown[]).map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
      const item = value as Record<string, unknown>;
      if (
        !["user", "lead", "contact", "email"].includes(String(item.type)) ||
        typeof item.name !== "string"
      )
        return fail();
      if (item.id !== null && typeof item.id !== "string") return fail();
      if (item.email !== null && typeof item.email !== "string") return fail();
      if (item.type === "email") {
        if (typeof item.email !== "string" || !item.email.trim()) return fail();
      } else if (typeof item.id !== "string" || !item.id.trim()) return fail();
      let { name } = item;
      if (item.type === "lead" || item.type === "contact") {
        const { records } = ctx.moduleStore(item.type === "lead" ? "Leads" : "Contacts");
        const person = records.get(String(item.id));
        if (!person) return fail();
        // The writer may have been shown a part of the name only, or in another order.
        const whole = person.fields[PERSON_NAME];
        if (typeof whole === "string" && whole) name = whole;
      }
      return {
        type: String(item.type),
        id: item.id as string | null,
        name,
        email: item.email as string | null,
      };
    });
  },
};
