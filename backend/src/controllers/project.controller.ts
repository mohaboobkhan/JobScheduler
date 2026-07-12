import { Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/db';
import { ProjectCreateSchema } from '../dto';
import { AuthRequest } from '../middleware/auth';

export async function listProjects(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  const projects = await db.all(
    `SELECT p.* 
     FROM organization_members om 
     JOIN projects p ON om.organization_id = p.organization_id 
     WHERE om.user_id = ?`,
    [req.user.id]
  );

  return res.status(200).json(projects);
}

export async function createProject(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const parsed = ProjectCreateSchema.parse(req.body);

  // Get user's organization
  const membership = await db.get(
    'SELECT organization_id FROM organization_members WHERE user_id = ? LIMIT 1',
    [req.user.id]
  );

  if (!membership) {
    return res.status(400).json({ error: 'User is not associated with any organization' });
  }

  const projectId = uuidv4();
  await db.run(
    'INSERT INTO projects (id, organization_id, name) VALUES (?, ?, ?)',
    [projectId, membership.organization_id, parsed.name]
  );

  const newProject = await db.get('SELECT * FROM projects WHERE id = ?', [projectId]);
  return res.status(201).json(newProject);
}
