// The 6-character setup-code exchange, in one place: mint a code from an
// encoded payload, redeem a code back into a scoped patch, and put what went
// wrong into a sentence the person standing at the board can act on.
//
// This lived at seven call sites and the copies drifted, which is how the
// photo keypad ended up answering every failure with "Code not found": a 503
// from the code service, a dead network and a genuinely expired code all read
// as "you typed it wrong", so the one repair a person would reach for (go back
// to your phone, mint a fresh code) was the one that could not possibly help.
// The video keypad next to it had the discrimination right the whole time.
// Owning the exchange here is what makes that class of drift impossible rather
// than merely fixed today.

import { fetchJSON } from './net.js';
import { WORKER_URL } from './env.js';
import { decodeCode } from './config.js';

// The four failures worth telling apart, because each one implies a different
// next move: mint a new code, wait, check the network, or make the board
// simpler. The worker has more states than this (invalid_json, missing_cfg,
// code_generation_failed); none of them is a distinction a user can act on, so
// they land in 'service_unavailable' along with everything else the service
// failed to answer properly.
export const FAILURE_KINDS = ['not_found', 'rate_limited', 'service_unavailable', 'too_large'];

export class SetupCodeError extends Error {
  constructor(kind, { status = null, cause = null } = {}) {
    super(`setup code ${kind}`);
    this.name = 'SetupCodeError';
    this.kind = kind;
    this.status = status;
    this.cause = cause;
  }
}

// One sentence per failure, no jargon, no status numbers: the board is read
// from a few feet away by someone who did not deploy it. The 404 and 503 lines
// are the ones the video keypad already shipped, kept word for word so nothing
// a user has learned to recognise changes underneath them.
const FAILURE_TEXT = {
  not_found: 'Code not found (codes expire after an hour).',
  rate_limited: 'Too many tries just now. Wait a few seconds and try again.',
  service_unavailable: "Couldn't reach the code service. Check the network and try again.",
  too_large: 'This setup is too big for a code. Remove a few cards and try again.',
};

// Anything that is not one of ours is something we did not anticipate, and the
// honest reading of that is "the service did not do its job".
export function codeFailureText(err) {
  return FAILURE_TEXT[err?.kind] ?? FAILURE_TEXT.service_unavailable;
}

// A NetError carries the HTTP status when the service answered and null when
// it never did (DNS failure, timeout, a worker that simply is not there), and
// a service that never answered is indistinguishable from an unavailable one
// as far as the user's next move goes.
function classify(err) {
  const status = err?.status ?? null;
  const kind = status === 404 ? 'not_found'
    : status === 429 ? 'rate_limited'
    : status === 413 ? 'too_large'
    : 'service_unavailable';
  return new SetupCodeError(kind, { status, cause: err });
}

// Payload in, code out. The payload is an already-encoded config string
// (encodeConfig, encodePhotosCode or encodeVideoCode); this module deliberately
// does not know which, so a new scope needs no change here.
export async function mintCode(payload) {
  try {
    const { code } = await fetchJSON(`${WORKER_URL}/code`, {
      method: 'POST',
      body: JSON.stringify({ cfg: payload }),
    });
    return code;
  } catch (err) {
    throw classify(err);
  }
}

// Codes are single use on the worker: redeeming one deletes it. So a code
// typed into the wrong keypad (a Live Video code on the Photos pane) was spent
// there, and the keypad's advice to enter it in the right place then failed
// with "Code not found". The last code this board decoded is kept, in memory
// only, for as long as the worker would have kept it (CODE_TTL_S, an hour)
// counted from the redemption, and a repeat of it is answered from here
// without the network. One entry, and only a success: a failure is never
// remembered, so retrying a code that did not work still asks the service.
// The ENCODED payload is what is kept and it is decoded afresh every time, so
// no two callers ever hold the same object.
//
// Applying a code to the draft in Settings does not forget it: the draft can
// still be cancelled, and the person may then want the same code again, which
// the worker can no longer give them. SAVING a draft that took it does
// (Settings' saveAndClose names the code here), so a board never re-applies a
// code it has already saved.
export const REMEMBER_MS = 60 * 60 * 1000;
let remembered = null; // { code, encoded, until }

// Forget the remembered code: `code` only if it is the one remembered (a later
// code typed elsewhere has replaced it, and that one stays), or whichever one
// it is when called with nothing, as the tests do.
export function forgetRedeemedCode(code) {
  if (code === undefined || remembered?.code === code) remembered = null;
}

// Code in, scoped patch out: { scope:'photos'|'video', patch } for the
// single-block codes, { scope:'full', cfg } for a whole board. Callers branch
// on scope; deciding what a patch means to a given surface is their business,
// not ours.
export async function redeemCode(code) {
  let encoded;
  if (remembered?.code === code && Date.now() < remembered.until) {
    encoded = remembered.encoded;
  } else {
    try {
      ({ cfg: encoded } = await fetchJSON(`${WORKER_URL}/code/${code}`));
    } catch (err) {
      throw classify(err);
    }
  }
  try {
    const decoded = await decodeCode(encoded);
    if (remembered?.code !== code) remembered = { code, encoded, until: Date.now() + REMEMBER_MS };
    return decoded;
  } catch (err) {
    // The service answered, but the payload will not decode (a truncated
    // write, a code minted by an older wire format). Nothing about the network
    // is wrong and nothing here can repair it, so the only move left is a fresh
    // code, which is exactly what the not_found sentence asks for.
    throw new SetupCodeError('not_found', { cause: err });
  }
}
