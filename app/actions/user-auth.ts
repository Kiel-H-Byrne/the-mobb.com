// app/actions/user-auth.ts
"use server";

import clientPromise, { DB_NAME } from "@/db/mongodb";
import { User } from "@/db/Types";
import { sendLoginNotificationEmail, sendWelcomeEmail } from "@/util/email";
import {
  createSessionToken,
  hasSessionSecret,
  SESSION_MAX_AGE_SECONDS,
  SessionUser,
  verifySessionToken,
} from "@/util/session";
import crypto from "crypto";
import { ObjectId } from "mongodb";
import { cookies, headers } from "next/headers";
import { z } from "zod";

const COOKIE_NAME = "mobb_user_session";
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(hash, "hex"));
}

const RegisterSchema = z.object({
  email: z.string().email("Please provide a valid email address."),
  password: z.string().min(6, "Password must be at least 6 characters."),
  name: z.string().optional(),
});

const LoginSchema = z.object({
  email: z.string().email("Please provide a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export async function registerUser(input: {
  email: string;
  password: string;
  name?: string;
}) {
  const parsed = RegisterSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid input." };
  }

  const { email, password, name } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  if (!hasSessionSecret()) {
    return { success: false, error: "Sign-in is temporarily unavailable." };
  }

  try {
    const client = await clientPromise;
    const db = client.db(DB_NAME);
    const usersCollection = db.collection<User>("users");

    const existing = await usersCollection.findOne({ email: normalizedEmail });
    if (existing) {
      return { success: false, error: "An account with this email already exists. Please log in." };
    }

    const hashedPassword = hashPassword(password);
    const newUser: User = {
      email: normalizedEmail,
      password: hashedPassword,
      name: name?.trim() || normalizedEmail.split("@")[0],
      role: "USER",
      createdAt: new Date(),
    };

    const result = await usersCollection.insertOne(newUser);
    const userId = result.insertedId.toString();

    const sessionPayload = {
      id: userId,
      email: normalizedEmail,
      name: newUser.name,
      role: newUser.role,
    };

    const token = createSessionToken(sessionPayload);
    const cookieStore = await cookies();
    cookieStore.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE_SECONDS,
      path: "/",
    });

    // Send welcome email (non-blocking)
    sendWelcomeEmail({
      email: normalizedEmail,
      name: newUser.name,
    }).catch((err) => console.error("Welcome email error:", err));

    return {
      success: true,
      user: sessionPayload,
    };
  } catch (error: any) {
    console.error("Register user error:", error);
    return { success: false, error: "Failed to create account. Please try again." };
  }
}

export async function loginUser(input: {
  email: string;
  password: string;
}) {
  const parsed = LoginSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid input." };
  }

  const { email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  if (!hasSessionSecret()) {
    return { success: false, error: "Sign-in is temporarily unavailable." };
  }

  try {
    const client = await clientPromise;
    const db = client.db(DB_NAME);
    const usersCollection = db.collection<User>("users");

    const user = await usersCollection.findOne({ email: normalizedEmail });
    if (!user || !user.password) {
      return { success: false, error: "Invalid email or password." };
    }

    const isValid = verifyPassword(password, user.password);
    if (!isValid) {
      return { success: false, error: "Invalid email or password." };
    }

    const sessionPayload = {
      id: String(user._id),
      email: user.email,
      name: user.name,
      role: user.role || "USER",
    };

    const token = createSessionToken(sessionPayload);
    const cookieStore = await cookies();
    cookieStore.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE_SECONDS,
      path: "/",
    });

    // Extract request metadata for security notification
    let ipAddress = "Unknown location";
    let userAgent = "Web Browser";
    try {
      const headersList = await headers();
      ipAddress =
        headersList.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        headersList.get("x-real-ip") ||
        "Unknown location";
      userAgent = headersList.get("user-agent") || "Web Browser";
    } catch {
      // headers() may throw in mock or test environments
    }

    // Send login security alert (non-blocking)
    sendLoginNotificationEmail({
      email: normalizedEmail,
      name: user.name,
      ipAddress,
      userAgent,
    }).catch((err) => console.error("Login notification email error:", err));

    return {
      success: true,
      user: sessionPayload,
    };
  } catch (error: any) {
    console.error("Login user error:", error);
    return { success: false, error: "Login failed. Please try again." };
  }
}

export async function getCurrentUser(): Promise<{
  id: string;
  email: string;
  name?: string;
  role: string;
} | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;

    return verifySessionToken<SessionUser>(token);
  } catch {
    return null;
  }
}

export async function logoutUser() {
  try {
    const cookieStore = await cookies();
    cookieStore.delete(COOKIE_NAME);
    cookieStore.delete("mobb_admin_token");
    return { success: true };
  } catch {
    return { success: false };
  }
}
