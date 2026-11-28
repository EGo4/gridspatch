/**
 * Local recovery: sets a new password for an existing email/password account
 * and signs that user out everywhere (deletes their sessions).
 * Run with: npx tsx scripts/reset-password.ts <email> <new-password>
 *
 * Writes through a plain PrismaClient, so the change is not audit-logged —
 * this is a break-glass tool for when no admin can log in, not a UI substitute.
 */
import { hashPassword } from "@better-auth/utils/password";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const [, , email, password] = process.argv;

if (!email || !password) {
  console.error("Usage: npx tsx scripts/reset-password.ts <email> <new-password>");
  process.exit(1);
}

try {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) {
    console.error(`No user with email ${email}.`);
    process.exitCode = 1;
  } else {
    const hashed = await hashPassword(password);
    const { count } = await db.account.updateMany({
      where: { userId: user.id, providerId: "credential" },
      data: { password: hashed },
    });
    if (count === 0) {
      console.error(`${email} has no email/password account to reset.`);
      process.exitCode = 1;
    } else {
      await db.session.deleteMany({ where: { userId: user.id } });
      console.log(`Password reset for ${email}.`);
    }
  }
} finally {
  await db.$disconnect();
}
