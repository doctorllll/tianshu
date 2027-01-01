import type { ChatFileAttachment } from "~/types";
import type { ChatAttachment, EnvironmentId } from "@t3tools/contracts";
import { useAssetUrls } from "~/assets/assetUrls";
import { GuestMessageAttachments } from "./GuestMessageAttachments";

export function UploadedMessageAttachments(props: {
  environmentId: EnvironmentId;
  attachments: ReadonlyArray<ChatAttachment>;
  onOpenAttachment?: (attachment: ChatFileAttachment) => void;
}) {
  const resources = props.attachments.map((attachment) => ({
    _tag: "attachment" as const,
    attachmentId: attachment.id,
  }));
  const urls = useAssetUrls(props.environmentId, resources);
  const urlById = new Map<string, string | undefined>();
  props.attachments.forEach((attachment, index) => {
    urlById.set(attachment.id, urls[index] ?? undefined);
  });
  const openUrl = (attachment: ChatAttachment) => {
    const url = urlById.get(attachment.id);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  return (
    <GuestMessageAttachments
      attachments={props.attachments}
      imageUrl={(attachment) => urlById.get(attachment.id)}
      onOpenImage={openUrl}
      onOpenFile={props.onOpenAttachment ?? openUrl}
    />
  );
}
