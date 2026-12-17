#include "airoha_targets.h"

/* ============================================================================
 * Apple MagicPairing (iCloud Connect) Production Module (MP2 / v1.5.0)
 * Targets: AB1571AM Pro 3 V7 TB (865.10) & Pro 2 V5.3 TB (705.59)
 *
 * Features:
 *  - L2CAP Fixed Channel CID 0x0030 registration + InfoRsp bit 48
 *  - Full Msg 1 -> Msg 2 -> Msg 3 -> Msg 4 zero-AD RFC 5297 AES-SIV + Ratchet
 *  - AACP 0x0030 RequestKeys / 0x0031 SendKeys / 0x0032 DeleteKeys + 0x001B hook
 *  - Dynamic HCI Link Key injection via bt_gap_get_link_key (Classic preserved)
 *  - Left <-> Right bud AWS-MCE key sync (event ID 0x5A) for seamless RHO
 *  - BLE RPA rotation from MagicAccIRK (ah(IRK, prand)) + MagicAccEncKey ADV
 *  - Zero extra static .bss addresses (state discovered via L2CAP CID 0x0030 node!)
 *
 * v1.7.0 (865 only) on top of the v1.5.0 on-air behaviour, which is unchanged:
 *  - Partner sync only while the AWS link is up (stock sender leaks its copy otherwise)
 *  - Link-key cache entry dropped when the stock stack stores a newer key for that address
 *  - iOS "Charging Case Sounds": control IDs 0x31/0x40 pushed after the AACP handshake
 *    and answered on the stock unknown-control path (stored in spare NV bytes)
 *  - Type-less DeleteKeys ("Forget This Device") also regenerates IRK + EncKey
 *  - Provisioning enabled once key AND hint are both held, even if they arrived apart
 *  - (DI) iOS accessory information kept when FB00, FB01 and FB02 are set but another identity key is missing
 *  - (V)  Apple hosts of Bluetooth class Computer (desktop/server/laptop) outside 0x4A00..0x4AFF no longer pinned at 0 dB
 *         (optional rule VP, off by default: Apple DI ProductID 0x0001 too)
 *  - (S)  stem swipes step from the host's last volume for Apple hosts that have no stock link key (iCloud-only hosts)
 *  Each item compiles out with -DMP_NO_<item> (builder: --without <item>) together with its hooks.
 * ============================================================================ */

#define MP_NV_MAGIC         0x31504D41u /* 'AMP1' */
#define MP_MAX_LINKKEYS     4u
#define MP_MAX_RATCHET_JUMP 64u
#define MP_RPA_ROTATE_TICKS 256u

#define MP_OP_MSG1_HINT      0x01u
#define MP_OP_MSG2_ACC_SIV   0x02u
#define MP_OP_MSG3_HOST_SIV  0x03u
#define MP_OP_STATUS         0xFFu

#define MP_STATUS_SUCCESS             0x00u
#define MP_STATUS_INTERNAL_ERROR      0x01u
#define MP_STATUS_KEY_NOT_FOUND       0x02u
#define MP_STATUS_INVALID_PARAMETERS  0x03u
#define MP_STATUS_UNSUPPORTED_VERSION 0x05u
#define MP_STATUS_FAILED_VERIFICATION 0x07u

/* Charging Case Sounds (AACP 0x0009 control IDs). Stored in v1.5.0's spare NV bytes:
 * reserved[1] = 0x31 config (0 = never set -> report 1/ON, 1 = ON, 2 = OFF)
 * pad[0]      = 0x40 volume + 1 (0 = never set -> report 100)                     */
#define AACP_CTRL_CASE_TONE_CFG 0x31u
#define AACP_CTRL_CASE_TONE_VOL 0x40u

typedef struct __attribute__((packed)) {
    uint32_t magic;
    uint8_t  has_cloud_keys;
    uint8_t  has_fc_cloud;
    uint8_t  reserved[2];
    uint32_t acc_ratchet;
    uint8_t  acc_irk[16];
    uint8_t  acc_enc_key[16];
    uint8_t  acc_key[16];
    uint8_t  acc_hint[16];
    uint8_t  fc_cloud_irk_wire[16];
    uint8_t  master_cloud_addr[6];
    uint8_t  pad[2];
} mp_nv_record_t;

_Static_assert(sizeof(mp_nv_record_t) == 100u, "NV record / AWS payload must stay 100 bytes (v1.5.0 layout)");

typedef struct {
    uint8_t valid;
    uint8_t bdaddr_le[6];
    uint8_t link_key[16];
} mp_linkkey_slot_t;

typedef struct {
    uint8_t  active;
    uint16_t handle;
    uint8_t  remote_bdaddr_le[6];
    uint32_t pending_ratchet;
    uint8_t  pending_key[16];
    uint8_t  siv_key[32];
    uint8_t  local_rand1[16];
    uint8_t  remote_rand[16];
} mp_session_t;

/* IMPORTANT: l2cap_node MUST be at offset 0 so walking L2CAP_EDR_USER_LIST_ADDR
 * for cid == 0x0030 directly yields `mp_state_t *` with zero extra BSS slots! */
typedef struct {
    bt_l2cap_fixed_node_t l2cap_node;
    uint32_t              magic;
    mp_nv_record_t        nv;
    mp_session_t          sess;
    uint32_t              adv_ticks;
    uint8_t               rpa_initialized;
    uint8_t               lk_next_idx;
    mp_linkkey_slot_t     lk_cache[MP_MAX_LINKKEYS];
#if !defined(MP_NO_S)
    /* v1.7.0 (S): the two tail-padding bytes of v1.5.0's struct (sizeof unchanged, asserted below) */
    uint8_t               s_level1;   /* last A2DP level + 1 of one host without a stock link key; 0 = none */
    uint8_t               s_tag;      /* 8-bit tag of that host's address */
#endif
} mp_state_t;
_Static_assert(sizeof(mp_state_t) == 0x138u, "mp_state_t must keep v1.5.0's size (S uses only its tail padding)");

static inline uint16_t rd_u16le(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}
static inline uint32_t rd_u32le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static inline void wr_u16le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)(v >> 8);
}
static inline void wr_u32le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
    p[2] = (uint8_t)((v >> 16) & 0xFFu);
    p[3] = (uint8_t)((v >> 24) & 0xFFu);
}

static mp_state_t *mp_get_state(void) {
    bt_l2cap_fixed_node_t *node = *(bt_l2cap_fixed_node_t * volatile *)L2CAP_EDR_USER_LIST_ADDR;
    for (int guard = 0; node && guard < 16; guard++) {
        if (node->cid == MP_CID) {
            mp_state_t *st = (mp_state_t *)node;
            return (st->magic == MP_NV_MAGIC) ? st : NULL;
        }
        node = (bt_l2cap_fixed_node_t *)node->next;
    }
    return NULL;
}

/* The stock sender (0x0825A348) mallocs len+1, then sends and frees only when
 * 0x0825C3AC() == 1; on any other value it returns without freeing. Ask first,
 * with the same test, so a down partner link costs nothing instead of leaking. */
static void mp_aws_sync(const mp_state_t *st) {
#if !defined(MP_NO_B2)
    if (fw_aws_link_state() == 1u) {
        fw_aws_sync_send(MP_AWS_EVENT_ID, &st->nv, (uint16_t)sizeof(st->nv));
    }
#else
    fw_aws_sync_send(MP_AWS_EVENT_ID, &st->nv, (uint16_t)sizeof(st->nv));
#endif
}

static void mp_save_nv(const mp_state_t *st, int sync_partner) {
    fw_nvkey_write(NVKEY_MAGIC_PAIRING, (const uint8_t *)&st->nv, (uint32_t)sizeof(st->nv));
    if (sync_partner) {
        mp_aws_sync(st);
    }
}

static void mp_gen_nonzero_16(uint8_t out[16]) {
    for (int tries = 0; tries < 8; tries++) {
        fw_gen_random(out, 16);
        if (!mp_is_all_zero(out, 16)) return;
    }
    out[0] = 0xA5u;
}

static void mp_rotate_ble_rpa(mp_state_t *st) {
    if (!st || mp_is_all_zero(st->nv.acc_irk, 16)) return;
    uint8_t rand4[4];
    uint8_t rpa_le[6];
    fw_gen_random(rand4, 4);
    mp_derive_ble_rpa(st->nv.acc_irk, rand4, rpa_le);
    fw_ble_set_rand_addr(rpa_le);
    st->rpa_initialized = 1u;
    st->adv_ticks = 0u;
}

static void mp_send_cid30(bt_acl_t *conn, const uint8_t *data, uint16_t len) {
    if (!conn || !data || len == 0) return;
    uint8_t *raw_pkt = fw_bt_alloc_pkt(0, (uint16_t)(len + 9u));
    if (!raw_pkt) return;
    mp_memcpy(raw_pkt + 9, data, len);
    fw_l2cap_send_fixed(conn, MP_CID, raw_pkt + 9, len, 0);
}

static void mp_send_status(bt_acl_t *conn, uint8_t status) {
    uint8_t pdu[3] = { MP_OP_STATUS, 0x01u, status };
    mp_send_cid30(conn, pdu, 3);
}

static void mp_cache_link_key(mp_state_t *st, const uint8_t bdaddr_le[6], const uint8_t lk[16]) {
    for (uint32_t i = 0; i < MP_MAX_LINKKEYS; i++) {
        if (st->lk_cache[i].valid && mp_memcmp(st->lk_cache[i].bdaddr_le, bdaddr_le, 6) == 0) {
            mp_memcpy(st->lk_cache[i].link_key, lk, 16);
            return;
        }
    }
    uint32_t idx = st->lk_next_idx % MP_MAX_LINKKEYS;
    st->lk_next_idx = (uint8_t)((idx + 1u) % MP_MAX_LINKKEYS);
    st->lk_cache[idx].valid = 1;
    mp_memcpy(st->lk_cache[idx].bdaddr_le, bdaddr_le, 6);
    mp_memcpy(st->lk_cache[idx].link_key, lk, 16);
}

/* ============================================================================
 * L2CAP Fixed Channel CID 0x0030 Handler
 * ============================================================================ */
static void mp_handle_msg1(mp_state_t *st, bt_acl_t *conn, uint16_t handle,
                           const uint8_t *p, uint16_t len) {
    if (len < 3u) { mp_send_status(conn, MP_STATUS_INVALID_PARAMETERS); return; }
    if (!st->nv.has_cloud_keys) { mp_send_status(conn, MP_STATUS_KEY_NOT_FOUND); return; }

    uint8_t count = p[2];
    const uint8_t *hint = NULL;
    const uint8_t *rand1 = NULL;
    uint32_t host_ratchet = 0;
    uint8_t got_ratchet = 0;

    uint16_t off = 3u;
    for (uint8_t i = 0; i < count && off + 4u <= len; i++) {
        uint16_t tag = rd_u16le(p + off);
        uint16_t tlen = rd_u16le(p + off + 2u);
        off += 4u;
        if (off + tlen > len) { mp_send_status(conn, MP_STATUS_INVALID_PARAMETERS); return; }
        if (tag == 0x0010u && tlen == 16u)      hint = p + off;
        else if (tag == 0x0020u && tlen == 16u) rand1 = p + off;
        else if (tag == 0x0100u && tlen == 4u)  { host_ratchet = rd_u32le(p + off); got_ratchet = 1; }
        off += tlen;
    }

    if (!hint || !rand1 || !got_ratchet) { mp_send_status(conn, MP_STATUS_INVALID_PARAMETERS); return; }
    if (mp_memcmp(hint, st->nv.acc_hint, 16) != 0) { mp_send_status(conn, MP_STATUS_KEY_NOT_FOUND); return; }

    uint8_t work_key[16];
    mp_memcpy(work_key, st->nv.acc_key, 16);
    uint32_t work_ratchet = st->nv.acc_ratchet;
    if (host_ratchet > work_ratchet) {
        uint32_t delta = host_ratchet - work_ratchet;
        if (delta > MP_MAX_RATCHET_JUMP) { mp_send_status(conn, MP_STATUS_KEY_NOT_FOUND); return; }
        mp_kdf1_ratchet(work_key, delta);
        work_ratchet = host_ratchet;
    }

    mp_session_t *s = &st->sess;
    mp_memset(s, 0, sizeof(*s));
    s->active = 1;
    s->handle = handle;
    mp_memcpy(s->remote_bdaddr_le, bt_acl_remote_addr(conn), 6);
    s->pending_ratchet = work_ratchet;
    mp_memcpy(s->pending_key, work_key, 16);
    mp_kdf2_siv_key(work_key, s->siv_key);
    mp_memcpy(s->local_rand1, rand1, 16);
    mp_gen_nonzero_16(s->remote_rand);

    uint8_t pt_acc[38];
    mp_memcpy(pt_acc, s->remote_rand, 16);
    mp_memcpy(pt_acc + 16, s->local_rand1, 16);
    const uint8_t *local_le = fw_get_local_bdaddr();
    for (int i = 0; i < 6; i++) pt_acc[32 + i] = local_le[5 - i];

    uint8_t msg2[69];
    msg2[0] = MP_OP_MSG2_ACC_SIV;
    msg2[1] = 0x01u;
    msg2[2] = 0x02u;
    wr_u16le(msg2 + 3, 0x0080u);
    wr_u16le(msg2 + 5, 54u);
    mp_aes_siv_encrypt(s->siv_key, pt_acc, 38u, msg2 + 7);
    wr_u16le(msg2 + 61, 0x0100u);
    wr_u16le(msg2 + 63, 4u);
    wr_u32le(msg2 + 65, work_ratchet);

    mp_send_cid30(conn, msg2, 69u);
}

static void mp_handle_msg3(mp_state_t *st, bt_acl_t *conn, uint16_t handle,
                           const uint8_t *p, uint16_t len) {
    mp_session_t *s = &st->sess;
    if (!s->active || s->handle != handle) { mp_send_status(conn, MP_STATUS_INTERNAL_ERROR); return; }
    if (len < 3u) { s->active = 0; mp_send_status(conn, MP_STATUS_INVALID_PARAMETERS); return; }

    uint8_t count = p[2];
    const uint8_t *siv_ct = NULL;
    uint16_t off = 3u;
    for (uint8_t i = 0; i < count && off + 4u <= len; i++) {
        uint16_t tag = rd_u16le(p + off);
        uint16_t tlen = rd_u16le(p + off + 2u);
        off += 4u;
        if (off + tlen > len) break;
        if (tag == 0x0080u && tlen == 80u) siv_ct = p + off;
        off += tlen;
    }
    if (!siv_ct) { s->active = 0; mp_send_status(conn, MP_STATUS_INVALID_PARAMETERS); return; }

    uint8_t pt_host[64];
    if (mp_aes_siv_decrypt(s->siv_key, siv_ct, 80u, pt_host) != 0 ||
        mp_memcmp(pt_host,      s->local_rand1, 16) != 0 ||
        mp_memcmp(pt_host + 32, s->remote_rand, 16) != 0 ||
        mp_memcmp(pt_host + 48, st->nv.acc_hint, 16) != 0) {
        s->active = 0;
        mp_send_status(conn, MP_STATUS_FAILED_VERIFICATION);
        return;
    }

    if (s->pending_ratchet > st->nv.acc_ratchet) {
        st->nv.acc_ratchet = s->pending_ratchet;
        mp_memcpy(st->nv.acc_key, s->pending_key, 16);
        mp_save_nv(st, 1);
    }

    uint8_t link_key[16];
    mp_kdf3_link_key(pt_host + 16, s->remote_rand, link_key);
    mp_cache_link_key(st, s->remote_bdaddr_le, link_key);
    s->active = 0;

    mp_send_status(conn, MP_STATUS_SUCCESS);
}

static void mp_l2cap_cid30_cb(uint32_t event, uint32_t status, const bt_l2cap_fixed_ind_t *ind) {
    (void)status;
    if (event != 3u || !ind || !ind->payload || ind->length < 2u) return;
    mp_state_t *st = mp_get_state();
    if (!st) return;
    bt_acl_t *conn = fw_find_acl_handle(ind->handle);
    if (!conn) return;

    uint8_t op  = ind->payload[0];
    uint8_t ver = ind->payload[1];
    if (ver != 0x01u) { mp_send_status(conn, MP_STATUS_UNSUPPORTED_VERSION); return; }
    if (op == MP_OP_MSG1_HINT)     mp_handle_msg1(st, conn, ind->handle, ind->payload, ind->length);
    else if (op == MP_OP_MSG3_HOST_SIV) mp_handle_msg3(st, conn, ind->handle, ind->payload, ind->length);
}

/* ============================================================================
 * AACP Key Provisioning (0x0030 RequestKeys, 0x0031 SendKeys, 0x0032 DeleteKeys)
 * ============================================================================ */
static void mp_send_aacp_keys(mp_state_t *st, uint8_t slot, uint16_t mask) {
    uint8_t pkt[64];
    pkt[0] = 0x04; pkt[1] = 0x00; pkt[2] = 0x04; pkt[3] = 0x00;
    pkt[4] = 0x31; pkt[5] = 0x00;
    uint8_t num = 0;
    uint16_t off = 7u;

    if (mask & 0x0001u) {
        wr_u16le(pkt + off, 0x0001u); wr_u16le(pkt + off + 2u, 16u);
        mp_memcpy(pkt + off + 4u, st->nv.acc_irk, 16u);
        off += 20u; num++;
    }
    if (mask & 0x0004u) {
        wr_u16le(pkt + off, 0x0004u); wr_u16le(pkt + off + 2u, 16u);
        mp_memcpy(pkt + off + 4u, st->nv.acc_enc_key, 16u);
        off += 20u; num++;
    }
    if (mask & 0x0100u) {
        wr_u16le(pkt + off, 0x0100u); wr_u16le(pkt + off + 2u, 4u);
        wr_u32le(pkt + off + 4u, st->nv.acc_ratchet);
        off += 8u; num++;
    }
    if (num == 0) return;
    pkt[6] = num;
    fw_newton_send_aacp(slot, pkt, off);
}

uint32_t mp_aacp_handle_ext(uint8_t slot, const uint8_t *pkt, uint16_t pkt_len) {
    if (pkt_len < 6u || pkt[5] != 0x00u) return 0;
    uint8_t op = pkt[4];
    if (op != 0x30u && op != 0x31u && op != 0x32u) return 0;

    mp_state_t *st = mp_get_state();
    if (!st) return 1;

    if (op == 0x30u) {
        if (pkt_len >= 8u) {
            uint16_t mask = rd_u16le(pkt + 6u);
            if (mask == 0) mask = 0x0005u;
            mp_send_aacp_keys(st, slot, mask);
        }
        return 1;
    }

    if (op == 0x31u) {
        if (pkt_len < 7u) return 1;
        uint8_t num = pkt[6];
        uint16_t off = 7u;
        uint8_t got_key = 0, got_hint = 0, dirty = 0;
        for (uint8_t i = 0; i < num && off + 4u <= pkt_len; i++) {
            uint16_t ktype = rd_u16le(pkt + off);
            uint16_t klen  = rd_u16le(pkt + off + 2u);
            off += 4u;
            if (off + klen > pkt_len) break;
            if (ktype == 0x0008u && klen == 16u) {
                mp_memcpy(st->nv.acc_key, pkt + off, 16u);
                st->nv.acc_ratchet = 1u;
                got_key = 1; dirty = 1;
            } else if (ktype == 0x0010u && klen == 16u) {
                mp_memcpy(st->nv.acc_hint, pkt + off, 16u);
                got_hint = 1; dirty = 1;
            } else if (ktype == 0x1000u && klen == 16u) {
                mp_memcpy(st->nv.fc_cloud_irk_wire, pkt + off, 16u);
                st->nv.has_fc_cloud = 1u; dirty = 1;
            } else if (ktype == 0x2000u && klen == 6u) {
                mp_memcpy(st->nv.master_cloud_addr, pkt + off, 6u);
                dirty = 1;
            }
            off += klen;
        }
        if (got_key && got_hint) st->nv.has_cloud_keys = 1u;
        /* v1.7.0: a host that sends the key and the hint in separate packets (Mac first)
         * is enabled once both are held. Only reachable where v1.5.0 stayed at
         * KEY_NOT_FOUND; a held key/hint pair is never cleared here. */
#if !defined(MP_NO_C3)
        if (!st->nv.has_cloud_keys &&
            !mp_is_all_zero(st->nv.acc_key, 16) && !mp_is_all_zero(st->nv.acc_hint, 16)) {
            st->nv.has_cloud_keys = 1u;
            dirty = 1;
        }
#endif
        if (dirty) {
            mp_save_nv(st, 1);
            mp_rotate_ble_rpa(st);
        }
        return 1;
    }

    /* op == 0x32: DeleteKeys */
    st->nv.has_cloud_keys = 0;
    st->nv.has_fc_cloud = 0;
    st->nv.acc_ratchet = 1u;
    mp_memset(st->nv.acc_key, 0, 16);
    mp_memset(st->nv.acc_hint, 0, 16);
    mp_memset(st->lk_cache, 0, sizeof(st->lk_cache));
#if !defined(MP_NO_C2)
    if (pkt_len == 6u || (pkt_len == 7u && pkt[6] == 0u)) {
        /* v1.7.0: type-less DeleteKeys ("Forget This Device") also drops the
         * account-bound identity so the buds can join a different account.
         * Only the payload-less forms: 6 bytes, or 7 bytes with a zero count.
         * Any longer packet (TLV list, mask form) keeps v1.5.0's behaviour. */
        mp_memset(st->nv.fc_cloud_irk_wire, 0, 16);
        mp_memset(st->nv.master_cloud_addr, 0, 6);
        mp_gen_nonzero_16(st->nv.acc_irk);
        mp_gen_nonzero_16(st->nv.acc_enc_key);
    }
#endif
    mp_save_nv(st, 1);
    mp_rotate_ble_rpa(st);
    return 1;
}

#if !defined(MP_NO_C1)
/* ---- Charging Case Sounds (AACP control IDs 0x31 / 0x40) ---- */
static uint8_t mp_case_tone_cfg(const mp_state_t *st) {
    return (st->nv.reserved[1] == 0x02u) ? 0x02u : 0x01u;
}

static uint8_t mp_case_tone_vol(const mp_state_t *st) {
    if (st->nv.pad[0] >= 1u && st->nv.pad[0] <= 101u) return (uint8_t)(st->nv.pad[0] - 1u);
    return 100u;
}

static void mp_send_aacp_ctrl(uint8_t slot, uint8_t id, uint8_t val) {
    /* Same 11-byte form as the stock control templates at 0x0830AE96 / 0x0830AEA1 */
    uint8_t pkt[11] = { 0x04u, 0x00u, 0x04u, 0x00u, 0x09u, 0x00u, id, val, 0x00u, 0x00u, 0x00u };
    fw_newton_send_aacp(slot, pkt, (uint16_t)sizeof(pkt));
}

/* BL hook at 0x0825AA46 (end of the AACP connection handshake): run the stock
 * routine first, then announce the two case-sound controls. */
void mp_aacp_post_reg_hook(uint8_t slot) {
    fw_aacp_post_reg(slot);
    mp_state_t *st = mp_get_state();
    if (!st) return;
    mp_send_aacp_ctrl(slot, AACP_CTRL_CASE_TONE_CFG, mp_case_tone_cfg(st));
    mp_send_aacp_ctrl(slot, AACP_CTRL_CASE_TONE_VOL, mp_case_tone_vol(st));
}

/* Called from the 0x0825AB06 trampoline (stock "unknown control ID" path of AACP
 * opcode 0x0009). Returns 1 when handled (packet freed by the stock exit), 0 to
 * let the stock path log it as before. */
uint32_t mp_aacp_handle_ctrl(uint8_t slot, const uint8_t *pkt, uint16_t pkt_len) {
    if (pkt_len < 8u) return 0;
    uint8_t id = pkt[6];
    if (id != AACP_CTRL_CASE_TONE_CFG && id != AACP_CTRL_CASE_TONE_VOL) return 0;

    mp_state_t *st = mp_get_state();
    if (!st) return 0;

    if (id == AACP_CTRL_CASE_TONE_CFG) {
        uint8_t v = pkt[7];
        if (v == 0x01u || v == 0x02u) {
            if (st->nv.reserved[1] != v) {
                st->nv.reserved[1] = v;
                mp_save_nv(st, 1);
            }
            mp_send_aacp_ctrl(slot, AACP_CTRL_CASE_TONE_CFG, v);
        } else {
            mp_send_aacp_ctrl(slot, AACP_CTRL_CASE_TONE_CFG, mp_case_tone_cfg(st));
        }
        return 1;
    }

    uint8_t vol = (pkt[7] > 100u) ? 100u : pkt[7];
    uint8_t enc = (uint8_t)(vol + 1u);
    if (st->nv.pad[0] != enc) {
        st->nv.pad[0] = enc;
        mp_save_nv(st, 1);
    }
    mp_send_aacp_ctrl(slot, AACP_CTRL_CASE_TONE_VOL, vol);
    return 1;
}
#endif /* !MP_NO_C1 */

void mp_aacp_send_0031_hook(uint8_t slot, const uint8_t *orig_buf, uint16_t orig_len) {
    mp_state_t *st = mp_get_state();
    if (!st) {
        fw_newton_send_aacp(slot, orig_buf, orig_len);
        return;
    }
    mp_send_aacp_keys(st, slot, 0x0005u);
    /* Opportunistically sync keys to Partner whenever Agent talks to an Apple host */
    mp_aws_sync(st);
}

/* ============================================================================
 * AWS-MCE Partner Sync RX Handler (event ID 0x5A)
 * Returns 1 if handled (Partner NVKEY updated), 0 to run stock AWS RX handler.
 * ============================================================================ */
uint32_t mp_aws_rx_handle(const uint8_t *data, uint32_t len) {
    if (!data || len != (uint32_t)(1u + sizeof(mp_nv_record_t)) || data[0] != MP_AWS_EVENT_ID) {
        return 0;
    }
    mp_state_t *st = mp_get_state();
    if (!st) return 1;

    mp_nv_record_t incoming;
    mp_memcpy(&incoming, data + 1, sizeof(incoming));
    if (incoming.magic != MP_NV_MAGIC) return 1;

    if (mp_memcmp(&st->nv, &incoming, sizeof(incoming)) != 0) {
        int irk_changed = (mp_memcmp(st->nv.acc_irk, incoming.acc_irk, 16) != 0);
        mp_memcpy(&st->nv, &incoming, sizeof(incoming));
        mp_save_nv(st, 0); /* Persist locally on Partner; do NOT echo back */
        if (irk_changed) mp_rotate_ble_rpa(st);
    }
    return 1;
}

/* ============================================================================
 * Boot Init, InfoRsp Bit 48, bt_gap_get_link_key, BLE ADV + RPA, ATCI Stub
 * ============================================================================ */
void mp_init_hook(void) {
    fw_newton_sub_init();
    if (mp_get_state()) return;

    mp_state_t *st = (mp_state_t *)fw_malloc((uint32_t)sizeof(mp_state_t));
    if (!st) return;
    mp_memset(st, 0, sizeof(*st));
    st->magic = MP_NV_MAGIC;

    uint32_t sz = (uint32_t)sizeof(st->nv);
    int32_t rc = fw_nvkey_read(NVKEY_MAGIC_PAIRING, (uint8_t *)&st->nv, &sz);
    if (rc != 0 || sz != (uint32_t)sizeof(st->nv) || st->nv.magic != MP_NV_MAGIC ||
        mp_is_all_zero(st->nv.acc_irk, 16) || mp_is_all_zero(st->nv.acc_enc_key, 16)) {
        mp_memset(&st->nv, 0, sizeof(st->nv));
        st->nv.magic = MP_NV_MAGIC;
        st->nv.acc_ratchet = 1u;
        mp_gen_nonzero_16(st->nv.acc_irk);
        mp_gen_nonzero_16(st->nv.acc_enc_key);
        mp_save_nv(st, 1);
    }
    if (st->nv.acc_ratchet == 0u) st->nv.acc_ratchet = 1u;

    /* Register CID 0x0030 into Airoha's BR/EDR user fixed-channel list */
    void **list_head = (void **)L2CAP_EDR_USER_LIST_ADDR;
    st->l2cap_node.next = *list_head;
    st->l2cap_node.cid  = MP_CID;
    st->l2cap_node.cb   = (void *)((uintptr_t)mp_l2cap_cid30_cb | 1u);
    *list_head = &st->l2cap_node;

    mp_rotate_ble_rpa(st);
}

void mp_write_info_rsp_hi(uint8_t *dst, uint32_t orig_hi) {
    fw_l2cap_write_u32le(dst, orig_hi | 0x00010000u);
}

void mp_gap_get_link_key(bt_gap_link_key_ind_t *info) {
    mp_state_t *st = mp_get_state();
    if (st && info) {
        for (uint32_t i = 0; i < MP_MAX_LINKKEYS; i++) {
            if (st->lk_cache[i].valid &&
                mp_memcmp(st->lk_cache[i].bdaddr_le, info->address, 6) == 0) {
                mp_memcpy(info->key, st->lk_cache[i].link_key, 16);
                info->key_type = 0x05u;
                return;
            }
        }
    }
    fw_orig_get_link_key(info);
}

/* v1.7.0: registered in place of the stock GAP app-event callback (literal
 * 0x0821E720). When the stock stack is about to store a newer link key for an
 * address (event 0x10000107 with a valid key type, handled by 0x0821E74C ->
 * 0x0821F92A), drop the cached MagicPairing key for that address so the next
 * lookup falls through to the stock store. Lookup order is unchanged. */
#if !defined(MP_NO_B4)
uint32_t mp_gap_event_hook(uint32_t event, uint32_t status, void *param) {
    if (event == GAP_EVT_LINK_KEY_STORE && param) {
        const bt_gap_link_key_ind_t *ind = (const bt_gap_link_key_ind_t *)param;
        if (ind->key_type != 0xFFu) {
            mp_state_t *st = mp_get_state();
            if (st) {
                for (uint32_t i = 0; i < MP_MAX_LINKKEYS; i++) {
                    if (st->lk_cache[i].valid &&
                        mp_memcmp(st->lk_cache[i].bdaddr_le, ind->address, 6) == 0) {
                        mp_memset(&st->lk_cache[i], 0, sizeof(st->lk_cache[i]));
                    }
                }
            }
        }
    }
    return fw_orig_gap_event_cb(event, status, param);
}
#endif /* !MP_NO_B4 */

/* v1.7.0 (DI): the stock loader 0x0825BF00 (boot, from 0x0825CEF8) reads the
 * accessory-information record behind the iOS AACP 0x1D "Information" frames
 * (model, serial, left/right serials, build) from eight NVKEYs. If any one read
 * fails it replaces the whole record with built-in defaults whose mode byte
 * (FB00) is 0, and the stock post-registration routine then sends no 0x1D at
 * all, so iOS shows model and serial as unknown. The stock result is kept when
 * every key is present, when FB00 is absent or 0, and (revision 2) when the
 * serial FB01 or the model FB02 is missing or longer than its field. Only when
 * FB00 != 0 is a single stored byte, FB01 and FB02 are stored and fit, and one
 * of the other five keys is missing: keep that mode and take each remaining
 * field from NV where it is present (built-in default otherwise), as a fully
 * provisioned unit would have it. Each key's stored length is checked against
 * its field before it is read. Nothing is written to NV. */
#if !defined(MP_NO_DI)
static const struct { uint16_t id; uint8_t off; uint8_t cap; } di_fields[] = {
    DEVINFO_FIELDS_INIT
};

/* Stored length of `id` if it is 1..cap and the read returns exactly that many bytes, else 0. */
static uint32_t mp_di_read(uint16_t id, uint8_t *buf, uint32_t cap) {
    uint32_t len = 0u;
    if (fw_nvkey_len(id, &len) != 0 || len == 0u || len > cap) return 0u;
    uint32_t n = len;
    if (fw_nvkey_read(id, buf, &n) != 0 || n != len) return 0u;
    return len;
}

void mp_devinfo_load_hook(void *ctx) {
    *(volatile uint8_t *)DEVINFO_LOADED_ADDR = 0u;   /* the loader only ever sets it: make it mean "this call read all eight" */
    fw_devinfo_load(ctx);
    if (*(volatile uint8_t *)DEVINFO_LOADED_ADDR != 0u) {
        return;                                   /* all eight keys present: stock record */
    }
    uint8_t buf[18];
    if (mp_di_read(0xFB00u, buf, 1u) != 1u || buf[0] == 0u) {
        return;                                   /* mode absent or 0: stock defaults, no 0x1D */
    }
    const uint8_t mode = buf[0];
    /* Revision 2 (review D1): act only when the serial (FB01) and the model (FB02) are both stored and
     * fit their fields. Otherwise keep the stock loader's result untouched (v1.5.0 behaviour), so the
     * firmware's placeholder model "A2084" or its shared default serial never reach the phone. */
    if (mp_di_read(0xFB01u, buf, 12u) == 0u || mp_di_read(0xFB02u, buf, 5u) == 0u) {
        return;
    }
    uint8_t *rec = (uint8_t *)DEVINFO_REC_ADDR;
    for (uint32_t i = 0; i < sizeof(di_fields) / sizeof(di_fields[0]); i++) {
        uint32_t n = mp_di_read(di_fields[i].id, buf, di_fields[i].cap);
        if (n != 0u) {
            mp_memset(rec + di_fields[i].off, 0, di_fields[i].cap);
            mp_memcpy(rec + di_fields[i].off, buf, n);
        }
    }
    rec[0] = mode;                                /* the stored FB00 value, as the stock loader keeps it */
    *(volatile uint8_t *)DEVINFO_LOADED_ADDR = 1u;
}
#endif /* !MP_NO_DI */

void mp_ble_adv_encrypt(void) {
    uint8_t *adv = (uint8_t *)BLE_ADV_PAYLOAD_BUF_ADDR;
    uint8_t pt[16];
    uint8_t ct[16];
    mp_memset(pt, 0, 16);
    pt[1] = adv[0x10];
    pt[2] = adv[0x11];
    pt[3] = adv[0x12];

    mp_state_t *st = mp_get_state();
    if (st) {
        if (!st->rpa_initialized || ++st->adv_ticks >= MP_RPA_ROTATE_TICKS) {
            mp_rotate_ble_rpa(st);
        }
    }
    const uint8_t *key = st ? st->nv.acc_enc_key : (const uint8_t *)STOCK_ENC_KEY_FLASH_ADDR;
    mp_aes128_ecb(key, pt, ct);
    mp_memcpy(adv + 0x0F, ct, 16);
}

uint32_t mp_atci_stub(void *param) {
    (void)param;
    return 1u;
}

#if !defined(MP_NO_V)
/* v1.7.0 (V): the vendor's Apple-mode volume pin. With the Apple-mode gate on (forced by ULTRA), the predicate
 * 0x08259C64 holds the A2DP gain at 0 dB at every AVRCP absolute volume for an Apple host (DI VendorID 0x004C, AACP
 * channel open) unless the stock "is Mac" test 0x08259AE4 accepts it, and that test only accepts DI ProductID
 * 0x4A00..0x4AFF. This hook replaces the predicate's only call of the test (0x08259C9E). It keeps every stock "Mac"
 * answer and adds one: an Apple host whose Class of Device is Computer/desktop, server or laptop is treated as a Mac
 * too, so the host's absolute volume is applied. Any other host (phone, tablet, handheld, wearable, other classes)
 * keeps the stock answer. The CoD is known only when the host opened the connection (HCI Connection Request, stored
 * in the device manager's 3-entry RAM table, cleared at init); when it is not known the getter returns 0 and the
 * stock answer stands. Placed in .mp_tail, after the whole module.
 * Optional rule P (item VP, off by default; compiled out with -DMP_NO_VP): an Apple host whose DI ProductID is 0x0001
 * is treated as a Mac too. 0x0001 is what system_profiler shows for an Intel Mac's controller on macOS 12+; that the
 * DI record carries the same value is not yet shown, so P stays off until a capture confirms it. */
#define MP_COD_MAJOR(c) (((c) >> 8) & 0x1Fu)
#define MP_COD_MINOR(c) (((c) >> 2) & 0x3Fu)
__attribute__((section(".mp_tail.v")))
uint32_t mp_vol_host_hook(const uint8_t *addr) {
    if (fw_is_mac(addr)) return 1u;
    uint32_t cod = fw_remote_cod(addr);
    if (MP_COD_MAJOR(cod) == 0x01u && MP_COD_MINOR(cod) >= 0x01u && MP_COD_MINOR(cod) <= 0x03u) return 1u;
#if defined(MP_WITH_VP) && !defined(MP_NO_VP)
    uint16_t pnp[3];
    pnp[0] = 0u; pnp[1] = 0u; pnp[2] = 0u;
    if (fw_remote_pnp(addr, pnp) == 0u && pnp[1] == 0x004Cu && pnp[0] == 0x0001u) return 1u;
#endif
    return 0u;
}
#endif /* !MP_NO_V */

#if !defined(MP_NO_S)
/* v1.7.0 (S): stem-swipe volume for Apple hosts that reach the buds only through the MagicPairing (iCloud) key.
 * The stock per-host level is the paired-host DB record type 2 (+0x20: u16 0xA000 | level). The stock writer stores
 * type 2 only when the same slot also holds a stock link key (0x0821F738 tests type 1), so for such a host no level is
 * ever kept: every read falls back to the default (13, or 15) and a swipe down from a phone at 25 % sends level 12
 * (80 %). S remembers that host's last level in RAM (the module state's two former padding bytes) and gives it to the
 * stock reader instead of the default. Nothing is written to NV; no DB slot is created, marked or cleared. Two hooks,
 * each one whole bl instruction:
 *   0x08219038  stock level store 0x08219020, its record read (bl 0x08218F68): when the read finds no record (stock
 *               then skips the store), remember the A2DP level being stored.
 *   0x08219246  stock level read 0x082191D8, its default (bl 0x082191A8), reached only when no valid level record
 *               exists: return the remembered level for that host instead.
 * S acts only for a host whose audio gain the stock pins at 0 dB (predicate 0x08259C64: Apple mode on, Apple host,
 * not a Mac), so the level it supplies never reaches the gain: it only sets the base a swipe steps from and the
 * absolute volume reported to the host. Every other case returns the stock value: a host with a stock link key
 * (type 1), a host whose DI VendorID is not 0x004C (or has no DI record), a Mac or any host the stock does not pin,
 * no module state, another host's tag, an out-of-range level, HFP/other volume types. */
__attribute__((section(".mp_tail.s")))
static mp_state_t *mp_s_state_for(const uint8_t *addr) {
    if (!addr) return 0;
    if (fw_bdb_find(addr, 1u, 0) == 0u) return 0;                        /* stock link key: stock behaviour */
    uint16_t pnp[3];
    pnp[0] = 0u; pnp[1] = 0u; pnp[2] = 0u;
    if (fw_remote_pnp(addr, pnp) != 0u || pnp[1] != 0x004Cu) return 0;   /* Apple hosts only */
    if (fw_vol_pinned(addr, 0u) == 0u) return 0;                         /* gain not pinned (a Mac, Apple mode off): stock */
    return mp_get_state();
}

__attribute__((section(".mp_tail.s")))
static uint8_t mp_s_tag(const uint8_t *addr) {
    uint32_t h = 0x5Au;
    for (uint32_t i = 0; i < 6u; i++) h = (h * 31u + addr[i]) & 0xFFu;
    return (uint8_t)h;
}

__attribute__((section(".mp_tail.s")))
uint32_t mp_s_rec_read(const uint8_t *addr, uint8_t *rec, uint32_t len, uint32_t which, const uint8_t *level) {
    uint32_t r = fw_vol_rec_read(addr, rec, len);
    if (r == 0u && which == 0u && level && *level <= fw_vol_max()) {
        mp_state_t *st = mp_s_state_for(addr);
        if (st) {
            st->s_level1 = (uint8_t)(*level + 1u);
            st->s_tag = mp_s_tag(addr);
        }
    }
    return r;
}

__attribute__((section(".mp_tail.s")))
uint32_t mp_s_default_level(uint32_t flag, const uint8_t *addr) {
    uint32_t d = fw_vol_default(flag);
    mp_state_t *st = mp_s_state_for(addr);
    if (st && st->s_level1 != 0u && st->s_tag == mp_s_tag(addr)) {
        uint32_t l = (uint32_t)st->s_level1 - 1u;
        if (l <= fw_vol_max()) return l;
    }
    return d;
}

/* bl targets. At 0x08219038 the store 0x08219020 holds `which` in r4 and the level pointer in r5; at 0x08219246 the
 * read 0x082191D8 holds the host address in r4. The shims pass them on and preserve r4..r11 and the stock arguments. */
__attribute__((naked, section(".mp_tail.s")))
void mp_s_store_shim(void) {
    __asm__ volatile(
        "push {r5, lr}\n\t"           /* r5 = level pointer, the 5th argument at [sp]; 8 bytes keep the alignment */
        "mov r3, r4\n\t"              /* which */
        "bl mp_s_rec_read\n\t"
        "pop {r5, pc}\n\t");
}

__attribute__((naked, section(".mp_tail.s")))
void mp_s_default_shim(void) {
    __asm__ volatile(
        "mov r1, r4\n\t"              /* host address */
        "b mp_s_default_level\n\t");
}
#endif /* !MP_NO_S */
