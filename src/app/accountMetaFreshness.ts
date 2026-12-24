/**
 * Monotonic version for account mutations.
 *
 * A mailbox metadata request captures this version before it starts. If the
 * user saves account settings while that request is in flight, the delayed
 * `GetAccount` / `ListAccounts` snapshot is stale even though the form is no
 * longer dirty, so the response must not roll the saved values back.
 */
let version = 0;

export function accountMetadataVersion(): number {
  return version;
}

export function markAccountMetadataMutated(): void {
  version += 1;
}
