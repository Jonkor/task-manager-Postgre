import fastifyPlugin from 'fastify-plugin';
import fastifyPostgres from '@fastify/postgres';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

async function dbConnector(
  fastify: FastifyInstance,
  options: FastifyPluginOptions
): Promise<void> {
  fastify.register(fastifyPostgres, {
    connectionString: 'postgres://postgres:basededatos@localhost:5432/taskmanagerapi'
  });
}

// Wrapping a plugin function with fastify-plugin exposes the decorators
// and hooks, declared inside the plugin to the parent scope.
export default fastifyPlugin(dbConnector);