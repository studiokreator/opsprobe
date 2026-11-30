import process from 'node:process';

const baseUrl = (process.env.SMOKE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const password = process.env.APP_PASSWORD;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function cookiesFrom(response) {
  return (response.headers.getSetCookie?.() ?? []).map((entry) => entry.split(';')[0]).join('; ');
}

async function check(name, path, expectedStatus, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    redirect: 'manual',
    cache: 'no-store',
  });
  assert(
    response.status === expectedStatus,
    `${name}: expected ${expectedStatus}, received ${response.status}`,
  );
  return response;
}

async function main() {
  await check('liveness', '/health/live', 200);
  await check('readiness', '/health/ready', 200);
  await check('shell', '/', 200);
  await check('protected API', '/api/info', 401);
  await check('protected metrics', '/metrics', 401);
  await check('unknown route', '/does-not-exist', 401);

  if (password !== undefined && password !== '') {
    const csrfResponse = await check('login csrf', '/api/auth/csrf', 200);
    const csrfToken = (await csrfResponse.json()).csrfToken;
    const cookie = cookiesFrom(csrfResponse);
    const loginResponse = await check('login', '/api/auth/login', 200, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': csrfToken,
        cookie,
      },
      body: JSON.stringify({ password }),
    });
    const sessionCookie = cookiesFrom(loginResponse);
    await check('authenticated API', '/api/info', 200, {
      headers: { cookie: sessionCookie },
    });
    await check('authenticated health', '/health', 200, {
      headers: { cookie: sessionCookie },
    });
  }

  console.log(`Smoke checks passed for ${baseUrl}.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
