import { Router } from "express";
import { getAvatar, getUser, updateUser } from "./users.ts";

export const usersRouter = Router();

usersRouter.get("/users/:id", getUser);
usersRouter.get("/users/:id/avatar", getAvatar);
usersRouter.put("/users/:id", updateUser);
