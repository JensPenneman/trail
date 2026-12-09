import { Button } from "../../ui/Button";
import { CopyField } from "../../ui/CopyField";
import { Notice } from "../../ui/Notice";
import "./ApiTokens.css";

interface ApiTokenSecretProps {
  secret: string;
  onDone: () => void;
}

/**
 * The one moment a token's secret is on screen: Trail keeps only a fingerprint of it, so it cannot be
 * shown again. The dialog around it cannot be dismissed by accident; "I have saved it" is the way out.
 */
export function ApiTokenSecret({ secret, onDone }: ApiTokenSecretProps) {
  return (
    <div className="token-secret">
      <Notice tone="warning" title="Copy it now: it cannot be shown again">
        <p>
          Put it into the app or script that uses it, or into your password manager. When it gets
          lost, revoke the token and create another.
        </p>
      </Notice>
      <CopyField label="API token" value={secret} />
      <div className="dialog__actions">
        <Button variant="primary" icon="check" onClick={onDone}>
          I have saved it
        </Button>
      </div>
    </div>
  );
}
