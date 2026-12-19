import { ai } from "./ai";
import { apple } from "./apple";
import { aws } from "./aws";
import { bluesky } from "./bluesky";
import { clerk } from "./clerk";
import { expo } from "./expo";
import { github } from "./github";
import { google } from "./google";
import { linear } from "./linear";
import { linkedin } from "./linkedin";
import { microsoft } from "./microsoft";
import { mongoatlas } from "./mongoatlas";
import { okta } from "./okta";
import { resend } from "./resend";
import { shopify } from "./shopify";
import { slack } from "./slack";
import { stripe } from "./stripe";
import { twilio } from "./twilio";
import { vercel } from "./vercel";
import { webauthn } from "./webauthn";
import { x } from "./x";
import type { ConsoleService } from "./types";

export type { ConsolePreset, ConsoleService, ConsoleVariable, PresetGroup } from "./types";

/** Every emulator's catalog of ready-made requests, shown by the request console at /playground/<name>. */
export const consoleServices: ConsoleService[] = [
  ai,
  apple,
  aws,
  bluesky,
  clerk,
  expo,
  github,
  google,
  linear,
  linkedin,
  microsoft,
  mongoatlas,
  okta,
  resend,
  shopify,
  slack,
  stripe,
  twilio,
  vercel,
  webauthn,
  x,
];
