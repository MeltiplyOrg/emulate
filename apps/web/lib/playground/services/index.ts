import { ai } from "./ai";
import { apple } from "./apple";
import { aws } from "./aws";
import { clerk } from "./clerk";
import { expo } from "./expo";
import { facebook } from "./facebook";
import { github } from "./github";
import { google } from "./google";
import { instagram } from "./instagram";
import { linear } from "./linear";
import { microsoft } from "./microsoft";
import { mongoatlas } from "./mongoatlas";
import { okta } from "./okta";
import { resend } from "./resend";
import { shopify } from "./shopify";
import { slack } from "./slack";
import { stripe } from "./stripe";
import { threads } from "./threads";
import { tiktok } from "./tiktok";
import { twilio } from "./twilio";
import { vercel } from "./vercel";
import { webauthn } from "./webauthn";
import { youtube } from "./youtube";
import type { ConsoleService } from "./types";

export type { ConsolePreset, ConsoleService, ConsoleVariable, PresetGroup } from "./types";

/** Every emulator's catalog of ready-made requests, shown by the request console at /playground/<name>. */
export const consoleServices: ConsoleService[] = [
  ai,
  apple,
  aws,
  clerk,
  expo,
  facebook,
  github,
  google,
  instagram,
  linear,
  microsoft,
  mongoatlas,
  okta,
  resend,
  shopify,
  slack,
  stripe,
  threads,
  tiktok,
  twilio,
  vercel,
  webauthn,
  youtube,
];
