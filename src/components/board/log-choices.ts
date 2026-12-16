// What staff can log with one click, shared by the profile's "What happened?" row and the buttons on the card face.

import type { ComponentType } from "react";
import { CalendarClock, Hourglass, Mail, PhoneCall, PhoneMissed, Send, Voicemail } from "lucide-react";
import type { Channel, LogResult, NextStepDetail } from "@/types";

export type LogKey = "spoke" | "left_voicemail" | "no_answer" | "emailed" | "mailed" | "promised";

export interface LogOption {
  key: LogKey;
  channel: Channel | null;
  result: LogResult | null;
  /** On the button. */
  label: string;
  /** In the toast and the history: "Logged: spoke". */
  logged: string;
  icon: ComponentType<{ className?: string }>;
}

/** In the order a caller meets them: the call's three results, then email, card, and a promise. */
export const LOG_OPTIONS: LogOption[] = [
  { key: "spoke", channel: "called", result: "spoke", label: "Spoke", logged: "spoke by phone", icon: PhoneCall },
  { key: "left_voicemail", channel: "called", result: "left_voicemail", label: "Left voicemail", logged: "left a voicemail", icon: Voicemail },
  { key: "no_answer", channel: "called", result: "no_answer", label: "No answer", logged: "called, no answer", icon: PhoneMissed },
  { key: "emailed", channel: "emailed", result: null, label: "Sent email", logged: "sent an email", icon: Mail },
  { key: "mailed", channel: "mailed", result: null, label: "Sent card", logged: "sent a card or letter", icon: Send },
  // A promise can come by phone, email or in person, so no channel is recorded.
  { key: "promised", channel: null, result: "promised", label: "Will give later", logged: "will give later", icon: CalendarClock },
];

export const logOption = (key: LogKey): LogOption => LOG_OPTIONS.find((o) => o.key === key)!;

/** The three commonest, on the card face: a caller can log without opening the profile. */
export const QUICK_KEYS: LogKey[] = ["spoke", "left_voicemail", "no_answer"];
/** Shorter words for the small buttons on a card. */
export const QUICK_LABEL: Record<string, string> = { spoke: "Spoke", left_voicemail: "Voicemail", no_answer: "No answer" };

/** The small icon beside the suggested next step. */
export const NEXT_STEP_ICON: Record<NextStepDetail["action"], ComponentType<{ className?: string }>> = {
  call: PhoneCall,
  email: Mail,
  card: Send,
  wait: Hourglass,
};
