import { NextResponse } from "next/server";
import { z } from "zod";
import { createId, getCollections } from "@/lib/db";
import { hashPassword, setSession } from "@/lib/auth";
import { homeFor } from "@/lib/access";

const schema = z.object({
  name: z.string().min(2),
  email: z.string().trim().email(),
  phone: z.string().trim().min(8),
  password: z.string().min(6),
  role: z.enum(["caregiver", "doctor"]).default("caregiver"),
  clinic: z.string().trim().max(120).optional(),
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid signup details." }, { status: 400 });

  const { users } = await getCollections();
  const email = parsed.data.email.toLowerCase();
  if (await users.findOne({ email })) {
    return NextResponse.json({ error: "An account already exists with this email." }, { status: 409 });
  }

  const user = {
    id: createId("user"),
    name: parsed.data.name,
    email,
    phone: parsed.data.phone,
    passwordHash: await hashPassword(parsed.data.password),
    createdAt: new Date().toISOString(),
    role: parsed.data.role,
    ...(parsed.data.role === "doctor" && parsed.data.clinic ? { clinic: parsed.data.clinic } : {}),
  };

  await users.insertOne(user);
  await setSession(user);

  return NextResponse.json({ user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role }, home: homeFor({ role: user.role, hasPatient: false }) });
}
