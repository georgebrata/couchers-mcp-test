# Integration tests

These tests are opt-in and must never target production `api.couchers.org`.

1. Check out `Couchers-org/couchers` at the commit in `proto/UPSTREAM_PIN.json` or current `develop` if you are investigating drift.
2. Start the full stack with `docker compose -f app/docker-compose.yml up --build`. Do not use `docker-compose.local-backend.yml`; that file expects the backend process to run outside Docker.
3. Seed a test user and mint two keys through local `Admin.CreateApiKey`: one scoped to `proto/allowed-methods-v1.json`, and one unrestricted key with an empty `allowed_methods` list.
4. `CreateApiKey` emails the secret and does not return it. Recover the key from MailDev or `user_sessions`.
5. Run:

```bash
COUCHERS_INTEGRATION=1 \
COUCHERS_GRPC_TARGET=localhost:1761 \
COUCHERS_INSECURE_LOCALHOST=true \
npm run test:integration
```
