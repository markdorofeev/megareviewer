import { Router } from "express";
import { getUser, updateUser } from "./users.ts";

export const usersRouter = Router();

usersRouter.get("/users/:id", getUser);
usersRouter.put("/users/:id", updateUser);
