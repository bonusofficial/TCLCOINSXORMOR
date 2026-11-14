import { Elysia, t } from "elysia";
import { withElysiaAudit } from "@/lib/server/audit-route";
import { prisma } from "@/lib/prisma";
import {
  authMacros,
  errorPlugin,
  loggerPlugin,
} from "@/lib/server/middleware";
import { logAudit } from "@/lib/server/audit";
import { renameDiscountEligibleUsername } from "@/lib/server/discount-sync";

const Params = t.Object({ id: t.String({ minLength: 1 }) });

const UserUpdateBody = t.Object({
  memberNo: t.Optional(t.Union([t.Number(), t.Null()])),
  name: t.Optional(t.String({ maxLength: 120 })),
  email: t.Optional(t.String({ maxLength: 255 })),
  username: t.Optional(t.String({ maxLength: 30 })),
  displayUsername: t.Optional(t.Union([t.String({ maxLength: 120 }), t.Null()])),
  image: t.Optional(t.Union([t.String(), t.Null()])),
  phone: t.Optional(
    t.Union([
      t.String({
        pattern: "^\\d{10}$",
        error: "เบอร์โทรศัพท์ต้องเป็นตัวเลข 10 หลัก",
      }),
      t.Null(),
    ])
  ),
  firstName: t.Optional(
    t.Union([t.String({ maxLength: 120 }), t.Null()])
  ),
  lastName: t.Optional(
    t.Union([t.String({ maxLength: 120 }), t.Null()])
  ),
  addressLine: t.Optional(
    t.Union([t.String({ maxLength: 1000 }), t.Null()])
  ),
  subdistrict: t.Optional(
    t.Union([t.String({ maxLength: 120 }), t.Null()])
  ),
  district: t.Optional(
    t.Union([t.String({ maxLength: 120 }), t.Null()])
  ),
  province: t.Optional(
    t.Union([t.String({ maxLength: 120 }), t.Null()])
  ),
  postalCode: t.Optional(
    t.Union([
      t.String({
        pattern: "^\\d{5}$",
        error: "รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก",
      }),
      t.Null(),
    ])
  ),
  emailVerified: t.Optional(t.Boolean()),
  role: t.Optional(
    t.Union([
      t.Literal("member"),
      t.Literal("vip"),
      t.Literal("agent"),
      t.Literal("admin"),
    ])
  ),
  // คอลัมน์ shopName/lineId เป็น TEXT และฝั่งลูกค้าไม่จำกัดความยาว (บางคนใส่ไลน์หลายไอดีคั่นด้วย ,)
  // ถ้าจำกัดสั้นกว่านี้ แอดมินจะบันทึกผู้ใช้คนนั้นไม่ได้เลย รวมถึงการเปลี่ยน role
  shopName: t.Optional(t.Union([t.String({ maxLength: 1000 }), t.Null()])),
  lineId: t.Optional(t.Union([t.String({ maxLength: 1000 }), t.Null()])),
});

function shape(u: {
  id: string;
  memberNo: number | null;
  name: string;
  email: string;
  username: string | null;
  displayUsername: string | null;
  image: string | null;
  role: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  addressLine: string | null;
  subdistrict: string | null;
  district: string | null;
  province: string | null;
  postalCode: string | null;
  emailVerified: boolean;
  shopName: string | null;
  lineId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...u,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

const app = new Elysia({ prefix: "/api/v1/users" })
  .use(loggerPlugin)
  .use(errorPlugin)
  .use(authMacros)

  /** GET /:id */
  .get(
    "/:id",
    async ({ params, status }) => {
      const u = await prisma.user.findUnique({ where: { id: params.id } });
      if (!u) return status(404, { ok: false, message: "ไม่พบผู้ใช้" });
      return { ok: true as const, data: shape(u) };
    },
    { params: Params, requireRole: "admin" }
  )

  /** PATCH /:id — แก้ไขข้อมูล + log audit */
  .patch(
    "/:id",
    async ({ params, body, user: actor, request, status }) => {
      const before = await prisma.user.findUnique({ where: { id: params.id } });
      if (!before)
        return status(404, { ok: false, message: "ไม่พบผู้ใช้" });

      const nextMemberNo =
        body.memberNo === undefined
          ? undefined
          : body.memberNo === null
            ? null
            : Number(body.memberNo);
      if (
        nextMemberNo !== undefined &&
        nextMemberNo !== null &&
        (!Number.isInteger(nextMemberNo) || nextMemberNo <= 0)
      ) {
        return status(400, {
          ok: false,
          message: "UID ต้องเป็นเลขจำนวนเต็มมากกว่า 0",
        });
      }

      const rawUsername =
        body.username === undefined ? undefined : body.username.trim();
      const nextUsername =
        rawUsername === undefined ? undefined : rawUsername.toLowerCase();
      if (body.username !== undefined && !nextUsername) {
        return status(400, { ok: false, message: "ต้องระบุ Username" });
      }
      if (
        nextUsername &&
        (nextUsername.length < 3 || nextUsername.length > 30)
      ) {
        return status(400, {
          ok: false,
          message: "Username ต้องมี 3-30 ตัวอักษร",
        });
      }

      const nextName =
        body.name !== undefined
          ? body.name.trim()
          : undefined;
      if (body.name !== undefined && !nextName) {
        return status(400, { ok: false, message: "ต้องระบุชื่อผู้ใช้" });
      }

      const nextEmail = body.email?.trim().toLowerCase();
      if (
        body.email !== undefined &&
        (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail))
      ) {
        return status(400, { ok: false, message: "รูปแบบอีเมลไม่ถูกต้อง" });
      }

      const nextDisplayUsername =
        body.displayUsername === undefined
          ? undefined
          : body.displayUsername?.trim() || null;
      const nextImage =
        body.image === undefined ? undefined : body.image?.trim() || null;
      const nextPhone =
        body.phone === undefined ? undefined : body.phone?.trim() || null;
      const nextFirstName =
        body.firstName === undefined
          ? undefined
          : body.firstName?.trim() || null;
      const nextLastName =
        body.lastName === undefined
          ? undefined
          : body.lastName?.trim() || null;
      const nextAddressLine =
        body.addressLine === undefined
          ? undefined
          : body.addressLine?.trim() || null;
      const nextSubdistrict =
        body.subdistrict === undefined
          ? undefined
          : body.subdistrict?.trim() || null;
      const nextDistrict =
        body.district === undefined
          ? undefined
          : body.district?.trim() || null;
      const nextProvince =
        body.province === undefined
          ? undefined
          : body.province?.trim() || null;
      const nextPostalCode =
        body.postalCode === undefined
          ? undefined
          : body.postalCode?.trim() || null;
      const nextShopName =
        body.shopName === undefined ? undefined : body.shopName?.trim() || null;
      const nextLineId =
        body.lineId === undefined ? undefined : body.lineId?.trim() || null;

      const [memberNoHit, emailHit, usernameHit] = await Promise.all([
        nextMemberNo !== undefined && nextMemberNo !== null
          ? prisma.user.findFirst({
              where: { id: { not: params.id }, memberNo: nextMemberNo },
              select: { id: true },
            })
          : Promise.resolve(null),
        nextEmail
          ? prisma.user.findFirst({
              where: { id: { not: params.id }, email: nextEmail },
              select: { id: true },
            })
          : Promise.resolve(null),
        nextUsername
          ? prisma.user.findFirst({
              where: { id: { not: params.id }, username: nextUsername },
              select: { id: true },
            })
          : Promise.resolve(null),
      ]);

      if (memberNoHit)
        return status(400, { ok: false, message: "UID นี้ถูกใช้แล้ว" });
      if (emailHit)
        return status(400, { ok: false, message: "อีเมลนี้ถูกใช้แล้ว" });
      if (usernameHit)
        return status(400, { ok: false, message: "Username นี้ถูกใช้แล้ว" });

      const saved = await prisma.user.update({
        where: { id: params.id },
        data: {
          ...(nextMemberNo !== undefined && { memberNo: nextMemberNo }),
          ...(nextName !== undefined && { name: nextName }),
          ...(nextEmail !== undefined && { email: nextEmail }),
          ...(nextUsername !== undefined && { username: nextUsername }),
          ...(nextDisplayUsername !== undefined && {
            displayUsername: nextDisplayUsername,
          }),
          ...(nextImage !== undefined && { image: nextImage }),
          ...(nextPhone !== undefined && { phone: nextPhone }),
          ...(nextFirstName !== undefined && { firstName: nextFirstName }),
          ...(nextLastName !== undefined && { lastName: nextLastName }),
          ...(nextAddressLine !== undefined && { addressLine: nextAddressLine }),
          ...(nextSubdistrict !== undefined && { subdistrict: nextSubdistrict }),
          ...(nextDistrict !== undefined && { district: nextDistrict }),
          ...(nextProvince !== undefined && { province: nextProvince }),
          ...(nextPostalCode !== undefined && { postalCode: nextPostalCode }),
          ...(body.emailVerified !== undefined && {
            emailVerified: body.emailVerified,
          }),
          ...(body.role !== undefined && { role: body.role }),
          ...(nextShopName !== undefined && { shopName: nextShopName }),
          ...(nextLineId !== undefined && { lineId: nextLineId }),
        },
      });

      // แอดมินเปลี่ยน username → ย้ายสิทธิ์ส่วนลดพิเศษให้ตามชื่อใหม่อัตโนมัติ
      if (
        nextUsername !== undefined &&
        before.username &&
        before.username !== nextUsername
      ) {
        await renameDiscountEligibleUsername(before.username, nextUsername);
      }

      // determine action type
      const isRoleChange = body.role !== undefined && body.role !== before.role;
      const responsePayload = {
        ok: true as const,
        message: "อัปเดตผู้ใช้แล้ว",
        data: shape(saved),
      };

      await logAudit({
        action: isRoleChange ? "USER_ROLE_CHANGE" : "USER_UPDATE",
        entityType: "user",
        entityId: saved.id,
        details: {
          before: {
            memberNo: before.memberNo,
            name: before.name,
            email: before.email,
            username: before.username,
            displayUsername: before.displayUsername,
            image: before.image,
            phone: before.phone,
            firstName: before.firstName,
            lastName: before.lastName,
            addressLine: before.addressLine,
            subdistrict: before.subdistrict,
            district: before.district,
            province: before.province,
            postalCode: before.postalCode,
            emailVerified: before.emailVerified,
            role: before.role,
            shopName: before.shopName,
            lineId: before.lineId,
          },
          after: {
            memberNo: saved.memberNo,
            name: saved.name,
            email: saved.email,
            username: saved.username,
            displayUsername: saved.displayUsername,
            image: saved.image,
            phone: saved.phone,
            firstName: saved.firstName,
            lastName: saved.lastName,
            addressLine: saved.addressLine,
            subdistrict: saved.subdistrict,
            district: saved.district,
            province: saved.province,
            postalCode: saved.postalCode,
            emailVerified: saved.emailVerified,
            role: saved.role,
            shopName: saved.shopName,
            lineId: saved.lineId,
          },
        },
        payload: { params, body },
        response: responsePayload,
        user: actor,
        request,
      });

      return responsePayload;
    },
    { params: Params, body: UserUpdateBody, requireRole: "admin" }
  )

  /** DELETE /:id — ลบผู้ใช้ + log audit */
  .delete(
    "/:id",
    async ({ params, user: actor, request, status }) => {
      const before = await prisma.user.findUnique({ where: { id: params.id } });
      if (!before)
        return status(404, { ok: false, message: "ไม่พบผู้ใช้" });

      // กันลบตัวเอง
      if (actor.id === params.id) {
        return status(400, { ok: false, message: "ไม่สามารถลบบัญชีตัวเองได้" });
      }

      await prisma.user.delete({ where: { id: params.id } });

      const responsePayload = {
        ok: true as const,
        message: "ลบผู้ใช้แล้ว",
      };

      await logAudit({
        action: "USER_DELETE",
        entityType: "user",
        entityId: before.id,
        details: {
          deletedUser: {
            email: before.email,
            name: before.name,
            role: before.role,
          },
        },
        payload: { params },
        response: responsePayload,
        user: actor,
        request,
      });

      return responsePayload;
    },
    { params: Params, requireRole: "admin" }
  );

export type UsersItemApp = typeof app;

export const GET = withElysiaAudit(app.handle);
export const PATCH = withElysiaAudit(app.handle);
export const DELETE = withElysiaAudit(app.handle);
