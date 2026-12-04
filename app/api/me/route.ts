import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { findPatientForUser, getCollections } from "@/lib/db";
import { homeFor } from "@/lib/access";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ user: null, patient: null });
  const patient = user.role === "doctor" ? null : await findPatientForUser(await getCollections(), user.id);
  return NextResponse.json({
    user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role ?? "caregiver" },
    patient,
    home: homeFor({ role: user.role, hasPatient: Boolean(patient) }),
  });
}
