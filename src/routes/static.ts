import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export function registerStaticRoutes(app: FastifyInstance): void {
  const sendShell = async (_request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    reply.header('cache-control', 'no-store');
    reply.type('text/html; charset=utf-8');
    return reply.sendFile('index.html');
  };

  app.get('/', sendShell);
  app.get('/login', sendShell);

  app.get('/favicon.svg', async (_request, reply) => {
    return reply.sendFile('favicon.svg');
  });

  app.get('/robots.txt', async (_request, reply) => {
    reply.type('text/plain; charset=utf-8');
    return reply.sendFile('robots.txt');
  });
}
