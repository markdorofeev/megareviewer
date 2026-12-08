import type { Request, Response } from "express";
import { findUser, saveUser } from "./store.ts";

/** GET /users/:id: the user, with the link to their avatar. */
export const getUser = async (req: Request, res: Response): Promise<void> => {
  const user = await findUser(req.params.id);
  if (user === null) {
    res.status(404).json({ error: "No such user" });
    return;
  }
  res.json({ id: user.id, name: user.name, avatarUrl: user.avatarUrl });
};

/** GET /users/:id/avatar: where the user's avatar is. */
export const getAvatar = async (req: Request, res: Response): Promise<void> => {
  const user = await findUser(req.params.id);
  if (user === null) {
    res.status(404).json({ error: "No such user" });
    return;
  }
  res.json({ url: user.avatarUrl });
};

/** PUT /users/:id: a new name. */
export const updateUser = async (req: Request, res: Response): Promise<void> => {
  const saved = await saveUser(req.params.id, { name: String(req.body.name) });
  res.status(saved ? 204 : 404).end();
};
