import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/db';
import { config } from '../config';
import { RegisterSchema, LoginSchema } from '../dto';
import { AuthRequest } from '../middleware/auth';

export async function register(req: Request, res: Response): Promise<Response> {
  const parsed = RegisterSchema.parse(req.body);
  
  // Check if email already exists
  const existing = await db.get('SELECT id FROM users WHERE email = ?', [parsed.email]);
  if (existing) {
    return res.status(400).json({ error: 'Email already registered' });
  }

  const userId = uuidv4();
  const passwordHash = await bcrypt.hash(parsed.password, 10);

  // Insert user, then create a default organization and project for them
  await db.transaction(async (tx) => {
    // 1. Insert user
    await tx.run(
      'INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)',
      [userId, parsed.email, passwordHash, parsed.name]
    );

    // 2. Insert organization
    const orgId = uuidv4();
    await tx.run('INSERT INTO organizations (id, name) VALUES (?, ?)', [
      orgId,
      `${parsed.name}'s Org`,
    ]);

    // 3. Link organization and user
    await tx.run(
      'INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)',
      [orgId, userId, 'ADMIN']
    );

    // 4. Create default project
    const projectId = uuidv4();
    await tx.run(
      'INSERT INTO projects (id, organization_id, name) VALUES (?, ?, ?)',
      [projectId, orgId, 'My First Project']
    );
  });

  return res.status(201).json({ message: 'User registered successfully' });
}

export async function login(req: Request, res: Response): Promise<Response> {
  const parsed = LoginSchema.parse(req.body);

  const user = await db.get('SELECT * FROM users WHERE email = ?', [parsed.email]);
  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const isPasswordValid = await bcrypt.compare(parsed.password, user.password_hash);
  if (!isPasswordValid) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  // Get user's projects and organizations
  const userOrg = await db.get(
    `SELECT o.id, o.name, om.role 
     FROM organization_members om 
     JOIN organizations o ON om.organization_id = o.id 
     WHERE om.user_id = ? LIMIT 1`,
    [user.id]
  );

  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name },
    config.JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.status(200).json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      organizationId: userOrg?.id || null,
      role: userOrg?.role || null,
    },
  });
}

export async function getProfile(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const user = await db.get('SELECT id, email, name, created_at FROM users WHERE id = ?', [req.user.id]);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  // Fetch linked projects
  const projects = await db.all(
    `SELECT p.id, p.name, p.organization_id, p.created_at
     FROM organization_members om
     JOIN projects p ON om.organization_id = p.organization_id
     WHERE om.user_id = ?`,
    [req.user.id]
  );

  return res.status(200).json({
    user,
    projects,
  });
}
