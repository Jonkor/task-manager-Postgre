import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import bcryptPlugin from 'fastify-bcrypt';
import jwtPlugin from '@fastify/jwt';
import { getUserSchema, postUserSchema, loginUserSchema, getTaskSchema, postTaskSchema, patchTaskSchema, deleteTaskSchema } from '../schemas/schemas.js';
import { v4 as uuidv4 } from 'uuid';

interface UserPayload {
  id: string;
  token: string[] | undefined;
  tokens: Record<string, string> | undefined;
}

interface DbUser {
  id: string;
  password: string;
  tokens: Record<string, string>;
}

interface PostUserBody {
  name: string;
  email: string;
  age: number;
  password: string;
}

interface LoginUserBody {
  email: string;
  password: string;
}

interface PatchUserBody {
  name?: string;
  email?: string;
  age?: number;
  password?: string;
}

interface TaskBody {
  description: string;
  completed: boolean;
}

interface PatchTaskBody {
  description?: string;
  completed?: boolean;
}

interface TaskParams {
  id: string;
}

interface TaskQuery {
  completed?: string;
  lastId?: string;
  sortBy?: string;
}

interface AuthenticatedRequest extends FastifyRequest {
  authUser: UserPayload;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: UserPayload;
  }

  interface FastifyInstance {
    authenticate(request: FastifyRequest, reply: FastifyReply): Promise<UserPayload | void>;
  }
}

function getBearerToken(request: FastifyRequest): string {
  const authorization = request.headers.authorization;

  if (!authorization?.startsWith('Bearer ')) {
    throw new Error('No token found');
  }

  return authorization.replace(/^Bearer\s+/i, '').trim();
}

async function routes(fastify: FastifyInstance, options: FastifyPluginOptions): Promise<void> {
  void options;

  await fastify.register(bcryptPlugin as unknown as Parameters<typeof fastify.register>[0], {
    saltWorkFactor: 12
  });

  await fastify.register(jwtPlugin as unknown as Parameters<typeof fastify.register>[0], {
    secret: 'wowsosecret'
  });

  fastify.decorateRequest('authUser');

  await fastify.decorate('authenticate', async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const client = await fastify.pg.connect();

    try {
      const tokenString = getBearerToken(request);
      const decoded = await request.jwtVerify<{ id: string }>();

      const { rows } = await client.query(
        `SELECT * FROM users
         WHERE EXISTS (SELECT 1 FROM jsonb_each_text(tokens) AS token(key, value) WHERE value = $1)
         AND id = $2`,
        [tokenString, decoded.id]
      );

      if (rows.length === 0) {
        throw new Error('No token found, please login');
      }

      request.authUser = {
        id: decoded.id,
        token: [authorizationValue(request)],
        tokens: rows[0].tokens as Record<string, string>
      };

      return request.authUser;
    } catch (err) {
      reply.send(err);
    } finally {
      client.release();
    }
  });

  fastify.get('/', async () => ({ hello: 'world' }));

  await fastify.get('/users/me', { schema: getUserSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;

    try {
      const { rows } = await client.query('SELECT name,email,age FROM users WHERE id=$1', [authReq.authUser.id]);
      reply.code(200);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post<{ Body: PostUserBody }>('/users', { schema: postUserSchema }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const { name, email, age, password } = req.body;
    const id = uuidv4();
    const hashedPassword = await fastify.bcrypt.hash(password);
    const createdAt = new Date().toISOString();
    const updatedAt = new Date().toISOString();
    const token = fastify.jwt.sign({ id }, { expiresIn: '7d' });
    const objectToken = { token };

    try {
      const { rows } = await client.query(
        'INSERT INTO users(ID,NAME,EMAIL,AGE,PASSWORD,TOKENS,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING NAME, EMAIL, AGE',
        [id, name, email, age, hashedPassword, objectToken, createdAt, updatedAt]
      );

      reply.code(201);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post<{ Body: LoginUserBody }>('/users/login', { schema: loginUserSchema }, async (req, reply) => {
    const { email, password } = req.body;
    const client = await fastify.pg.connect();

    try {
      const { rows } = await client.query('SELECT * FROM users WHERE email=$1', [email]);

      if (rows.length === 0) {
        return reply.status(400).send({ error: 'User not found' });
      }

      const user = rows[0] as DbUser;
      const isMatch = await fastify.bcrypt.compare(password, user.password);

      if (!isMatch) {
        return reply.status(401).send({ error: 'Invalid credentials' });
      }

      const token = fastify.jwt.sign({ id: user.id }, { expiresIn: '7d' });
      const existingTokens = user.tokens ?? {};
      existingTokens[`token${Object.keys(existingTokens).length + 1}`] = token;
      const updatedAt = new Date().toISOString();

      const updatedUserResult = await client.query(
        `UPDATE users SET
         tokens = COALESCE($1, tokens), "updatedAt" = COALESCE($2, "updatedAt")
         WHERE id = $3 RETURNING *`,
        [existingTokens, updatedAt, user.id]
      );

      const updatedUser = updatedUserResult.rows[0];
      await reply.send({ message: 'Login successful', user: updatedUser, token });
      return updatedUser;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post('/users/logout', { onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;

    try {
      const userId = authReq.authUser.id;
      const token = getBearerToken(req);

      const rows = await client.query(
        `UPDATE users
         SET tokens = tokens - (
           SELECT key FROM jsonb_each_text(tokens)
           WHERE value = $1
         )
         WHERE id = $2`,
        [token, userId]
      );

      authReq.authUser.token = undefined;
      reply.send({ message: 'Logged out successfully' });
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post('/users/logoutAll', { onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;

    try {
      const userId = authReq.authUser.id;
      const rows = await client.query(
        `UPDATE users
         SET tokens = '{}'::jsonb
         WHERE id = $1`,
        [userId]
      );

      authReq.authUser.token = undefined;
      authReq.authUser.tokens = undefined;
      reply.send({ message: 'Logged out all sessions successfully' });
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.patch<{ Body: PatchUserBody }>('/users/me', { onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;
    const updates = Object.keys(req.body);
    const allowedUpdates = ['name', 'email', 'age', 'password'];
    const isValidOperation = updates.every((update) => allowedUpdates.includes(update));

    if (!isValidOperation) {
      return reply.status(400).send({ error: 'Invalid update' });
    }

    const { name, email, age, password } = req.body;

    try {
      let hashedPassword: string | undefined;

      if (password !== undefined && password !== null) {
        hashedPassword = await fastify.bcrypt.hash(password);
      }

      const createdAt = new Date().toISOString();
      const updatedAt = new Date().toISOString();
      const query = {
        text: `UPDATE users SET
               name = COALESCE($1, name), email = COALESCE($2, email), age = COALESCE($3, age), password = COALESCE($4, password), "createdAt" = COALESCE($5, "createdAt"), "updatedAt" = COALESCE($6, "updatedAt")
               WHERE id = $7 RETURNING name,email`,
        values: [name, email, age, hashedPassword, createdAt, updatedAt, authReq.authUser.id]
      };

      const { rows } = await client.query(query);
      reply.code(204);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.delete('/users/me', { onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;

    try {
      const { rows } = await client.query('DELETE FROM users WHERE id= $1 RETURNING name,email', [authReq.authUser.id]);
      reply.code(204);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post('/users/me/avatar', { onRequest: [fastify.authenticate] }, async (_req, reply) => {
    reply.code(200).send('SUCCESS');
  });

  await fastify.get<{ Querystring: TaskQuery }>('/tasks', { schema: getTaskSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.authUser.id;
    const limit = 2;

    try {
      let query = 'SELECT * FROM tasks WHERE "userId"=$1';
      const values: (string | boolean | number)[] = [userId];
      let paramIndex = 2;

      if (req.query.completed !== undefined) {
        query += ` AND completed=$${paramIndex}`;
        values.push(req.query.completed === 'true');
        paramIndex++;
      }

      if (req.query.lastId !== undefined) {
        query += ` AND id > $${paramIndex}`;
        values.push(req.query.lastId);
        paramIndex++;
      }

      let orderBy = ' ORDER BY "createdAt"';

      if (req.query.sortBy !== undefined) {
        const parts = req.query.sortBy.split('_');
        const validFields = ['createdAt', 'id', 'description', 'completed'];
        const sortField = parts[0];
        const sortOrder = parts[1]?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

        if (sortField && validFields.includes(sortField)) {
          orderBy = ` ORDER BY "${sortField}" ${sortOrder}`;
        }
      }

      query += orderBy;
      query += ` LIMIT $${paramIndex}`;
      values.push(limit);

      const { rows } = await client.query(query, values);

      if (rows.length === 0) {
        return reply.status(404).send({ error: "You don't have tasks" });
      }

      reply.code(200);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.get<{ Params: TaskParams }>('/tasks/:id', { schema: getTaskSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;

    try {
      const { rows } = await client.query('SELECT * FROM tasks WHERE id=$1 AND "userId"=$2', [req.params.id, authReq.authUser.id]);

      if (rows.length === 0) {
        return reply.status(404).send({ error: 'Task not found' });
      }

      reply.code(200);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.post<{ Body: TaskBody }>('/tasks', { schema: postTaskSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;
    const { description, completed } = req.body;
    const id = uuidv4();
    const userId = authReq.authUser.id;
    const createdAt = new Date().toISOString();
    const updatedAt = new Date().toISOString();

    try {
      const { rows } = await client.query(
        'INSERT INTO tasks(ID,DESCRIPTION,COMPLETED,"createdAt", "updatedAt", "userId") VALUES ($1,$2,$3,$4,$5,$6) RETURNING DESCRIPTION,COMPLETED',
        [id, description, completed, createdAt, updatedAt, userId]
      );

      reply.code(201);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.patch<{ Params: TaskParams; Body: PatchTaskBody }>('/tasks/:id', { schema: patchTaskSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.authUser.id;
    const updates = Object.keys(req.body);
    const allowedUpdates = ['description', 'completed'];
    const isValidOperation = updates.every((update) => allowedUpdates.includes(update));

    if (!isValidOperation) {
      return reply.status(400).send({ error: 'Invalid update' });
    }

    const { description, completed } = req.body;
    const createdAt = new Date().toISOString();
    const updatedAt = new Date().toISOString();
    const query = {
      text: `UPDATE tasks SET
             description = COALESCE($1, description), completed = COALESCE($2, completed), "createdAt" = COALESCE($3, "createdAt"), "updatedAt" = COALESCE($4, "updatedAt")
             WHERE id = $5 RETURNING *`,
      values: [description, completed, createdAt, updatedAt, req.params.id]
    };

    try {
      const { rowCount } = await client.query('SELECT * FROM tasks WHERE id=$1 AND "userId"=$2', [req.params.id, userId]);

      if (rowCount === 0) {
        return reply.status(404).send({ error: 'Task not found' });
      }

      const { rows } = await client.query(query);
      reply.code(204);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });

  await fastify.delete<{ Params: TaskParams }>('/tasks/:id', { schema: deleteTaskSchema, onRequest: [fastify.authenticate] }, async (req, reply) => {
    const client = await fastify.pg.connect();
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.authUser.id;

    try {
      const { rows } = await client.query('DELETE FROM tasks WHERE id=$1 AND "userId"=$2 RETURNING *', [req.params.id, userId]);

      if (rows.length === 0) {
        return reply.status(404).send({ error: 'No task found' });
      }

      reply.code(204);
      return rows;
    } catch (error) {
      throw new Error(String(error));
    } finally {
      client.release();
    }
  });
}

function authorizationValue(request: FastifyRequest): string {
  return request.headers.authorization ?? '';
}

export default routes;
