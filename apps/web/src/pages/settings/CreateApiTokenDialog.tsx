import type { ApiKeyWithSecretResponse, CreateApiKeyRequest } from "@trail/contracts/apiKey";
import { useState } from "react";
import { useCreateApiToken } from "../../queries/useCreateApiToken";
import { Dialog } from "../../ui/Dialog";
import { useAnnounce } from "../../ui/useAnnounce";
import { ApiTokenForm } from "./ApiTokenForm";
import { ApiTokenSecret } from "./ApiTokenSecret";

interface CreateApiTokenDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Creating a token: its name and expiry, then its secret, once. The secret is state of this dialog only;
 * closing the dialog drops it.
 */
export function CreateApiTokenDialog({ open, onClose }: CreateApiTokenDialogProps) {
  const announce = useAnnounce();
  const createToken = useCreateApiToken();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [created, setCreated] = useState<ApiKeyWithSecretResponse | null>(null);
  const close = () => {
    setCreated(null);
    setRefusal(null);
    onClose();
  };
  const submit = (request: CreateApiKeyRequest) => {
    setSending(true);
    setRefusal(null);
    void createToken(request).then(
      (response) => {
        setSending(false);
        setCreated(response);
        announce(`Token ${response.token.name} created. Copy it now.`);
      },
      (error: unknown) => {
        setSending(false);
        setRefusal(error);
      },
    );
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={created === null ? "Create an API token" : `Copy the token “${created.token.name}”`}
      description={
        created === null
          ? "For an agent that reads your Trail data through the MCP endpoint."
          : undefined
      }
      size={created === null ? "l" : "m"}
      dismissible={created === null && !sending}
    >
      {created === null ? (
        <ApiTokenForm sending={sending} refusal={refusal} onSubmit={submit} onCancel={close} />
      ) : (
        <ApiTokenSecret secret={created.secret} onDone={close} />
      )}
    </Dialog>
  );
}
