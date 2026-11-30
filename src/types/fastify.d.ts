import type { AuthContext } from '../services/auth.js';
import type { ReadinessState } from './app.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }

  interface FastifyInstance {
    readiness: ReadinessState;
  }
}
