import type { CreateApiKeyRequest } from "@trail/contracts/apiKey";
import { type FormEvent, useState } from "react";
import { ApiError } from "../../api/ApiError";
import { useSessionUser } from "../../app/useSessionUser";
import { useFormatter } from "../../format/useFormatter";
import { addDays } from "../../time/addDays";
import { useToday } from "../../time/useToday";
import { Button } from "../../ui/Button";
import { errorMessage } from "../../ui/errorMessage";
import { Notice } from "../../ui/Notice";
import { SelectField } from "../../ui/SelectField";
import { TextField } from "../../ui/TextField";
import { type ExpiryChoice, expiryChoices, expiryInstant, latestExpiryDay } from "./tokenExpiry";
import "./ApiTokens.css";

type Problems = Partial<Record<"name" | "expiry", string>>;

interface ApiTokenFormProps {
  sending: boolean;
  /** The last refusal, or null: a field's problem sits on its field, anything else in a notice. */
  refusal: unknown;
  onSubmit: (request: CreateApiKeyRequest) => void;
  onCancel: () => void;
}

/**
 * The settings of a new token: a name, the one permission (read, shown as a fact), and when it expires:
 * 30 days, 90 days, a year, or a date at most a year ahead.
 */
export function ApiTokenForm({ sending, refusal, onSubmit, onCancel }: ApiTokenFormProps) {
  const format = useFormatter();
  const { timezone } = useSessionUser();
  const today = useToday();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<ExpiryChoice>("30-days");
  const [date, setDate] = useState(addDays(today, 30));
  const [problems, setProblems] = useState<Problems>({});

  const latest = latestExpiryDay(today);
  const dateValid = date !== "" && date >= today && date <= latest;
  const shownExpiry =
    expiry === "date"
      ? dateValid
        ? expiryInstant("date", { now: Date.now(), date, timeZone: timezone })
        : null
      : expiryInstant(expiry, { now: Date.now(), date, timeZone: timezone });
  // The refusal's field problems (the server's words) show on the field they belong to.
  const refusedField = (field: string): string | undefined =>
    refusal instanceof ApiError ? refusal.fields[field]?.join(" ") : undefined;
  const nameProblem = problems.name ?? refusedField("name");
  const expiryProblem = problems.expiry ?? refusedField("expiresAt");
  const fieldRefused =
    refusedField("name") !== undefined || refusedField("expiresAt") !== undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    const found: Problems = {
      ...(trimmed === "" || trimmed.length > 60 ? { name: "Use 1 to 60 characters." } : {}),
      ...(expiry === "date" && !dateValid
        ? { expiry: "Pick a day from today up to a year ahead." }
        : {}),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    onSubmit({
      name: trimmed,
      scopes: ["read"],
      expiresAt: expiryInstant(expiry, { now: Date.now(), date, timeZone: timezone }),
    });
  };

  return (
    <form className="token-form" onSubmit={submit} noValidate>
      <TextField
        label="Name"
        hint="Where it is used, e.g. “Home Assistant” or “Calendar agent”."
        value={name}
        maxLength={60}
        required
        autoComplete="off"
        data-autofocus
        error={nameProblem ?? null}
        onChange={(event) => setName(event.currentTarget.value)}
      />

      <div className="token-permission">
        <p className="field__label">Permission</p>
        <p>
          <code className="mono">read</code>: it reads your data and changes nothing. A token runs
          no command.
        </p>
      </div>

      <div className="token-expiry">
        <SelectField
          label="Expires"
          value={expiry}
          hint={
            shownExpiry === null
              ? undefined
              : `It stops working on ${format.dateTime(shownExpiry)}.`
          }
          error={expiry === "date" ? null : (expiryProblem ?? null)}
          onChange={(event) => {
            const next = expiryChoices.find((choice) => choice.value === event.currentTarget.value);
            if (next !== undefined) setExpiry(next.value);
          }}
        >
          {expiryChoices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
        {expiry === "date" ? (
          <TextField
            label="Last day it works"
            type="date"
            min={today}
            max={latest}
            value={date}
            error={expiryProblem ?? null}
            onChange={(event) => setDate(event.currentTarget.value)}
          />
        ) : null}
      </div>

      {refusal === null || fieldRefused ? null : (
        <Notice tone="danger" role="alert" title="The token was not created">
          <p>{errorMessage(refusal)}</p>
        </Notice>
      )}
      <div className="dialog__actions">
        <Button onClick={onCancel} disabled={sending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" icon="key" busy={sending}>
          Create token
        </Button>
      </div>
    </form>
  );
}
