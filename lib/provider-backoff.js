export class ProviderBackoffError extends Error {
  constructor(seconds) {
    super('Provider requests are temporarily rate-limited.');
    this.retryAfterSeconds = seconds;
  }
}
