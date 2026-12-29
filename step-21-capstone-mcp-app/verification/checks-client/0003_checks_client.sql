-- Registers scripts/login.mjs as an app, so that a test user can sign in for the oracle comparison and the isolation check.
-- It has no secret: a program on your own computer could not keep one. PKCE protects the sign-in instead, and the
-- answer can only go to this computer. It may ask for reading and nothing else.
--
-- It is not in migrations/, for two reasons: a server for real customers should not have it, and it needs the row
-- of /mcp in "oauthResource", which the server writes when it is first used. So: after the first deploy.
INSERT OR IGNORE INTO "oauthClient" ("id", "clientId", "name", "redirectUris", "scopes", "grantTypes", "responseTypes", "tokenEndpointAuthMethod", "applicationType", "requirePKCE", "disabled", "createdAt", "updatedAt") VALUES ('step-21-checks', 'learn-mcp-step-21-checks', 'Stockroom checks', '["http://127.0.0.1:8976/callback"]', '["stock:read"]', '["authorization_code"]', '["code"]', 'none', 'native', 1, 0, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z');
INSERT OR IGNORE INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") SELECT 'step-21-checks', 'learn-mcp-step-21-checks', "identifier", '2026-12-29T00:00:00.000Z' FROM "oauthResource" WHERE "identifier" LIKE '%/mcp';
