import { useLocale } from "gt-react";
import { isChineseLocale } from "./customLocale";
import { interactionCopy } from "./interactionCopy";

const zh = interactionCopy("zh-CN");
const en = interactionCopy("en");

export function useInteractionCopy() {
  return isChineseLocale(useLocale()) ? zh : en;
}
