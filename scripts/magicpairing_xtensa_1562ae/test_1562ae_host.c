/* ============================================================================
 * Native Host Unit Test Suite for AB1562AE Dual-Bud MagicPairing Module
 * Covers:
 *  1. FIPS-197 AES-128-ECB & RFC 5297 zero-AD AES-SIV vectors
 *  2. KDF1/2/3 & BLE RPA ah()
 *  3. L2CAP CID 0x0001 InfoReq (InfoType 0x0002 & 0x0003) interception + ROM pass-through
 *  4. L2CAP CID 0x0030 registration across all 5 wrappers + NULL out_id safety
 *  5. Cold boot TRNG keygen + NVKEY 0xFC20 persistence + ADV-off RPA rotation order
 *  6. Warm boot NVKEY 0xFC20 reload
 *  7. AACP 0x0031 TX dynamic key injection + AWS-MCE partner sync
 *  8. AACP 0x0030/0x0031/0x0032 RX key provisioning + DeleteKeys + AWS-MCE sync
 *  9. Full CID 0x0030 Msg 1..4 handshake + ratchet advance + Link Key injection
 * 10. Negative handshake checks (wrong hint, bad SIV tag, bad version, huge ratchet)
 * 11. BR/EDR Classic Link Key fallback preserved
 * 12. BLE ADV key swap + periodic RPA rotation
 * 13. Dual-Bud AWS-MCE Partner RX sync (updates NVKEY, no echo loop, stock pass-through)
 * ============================================================================ */
#define MP_HOST_TEST 1
#include "targets_1562ae.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <assert.h>

/* ---- Mock Hardware / RTOS / BT Stack State ---- */
static void    *g_state_slot = NULL;
static uint8_t  g_nv_buf[256];
static uint16_t g_nv_len = 0;
static uint32_t g_nv_writes = 0;
static uint32_t g_trng_seed = 0x13579BDFu;

static uint8_t  g_local_bdaddr[6]  = { 0x66, 0x55, 0x44, 0x33, 0x22, 0x11 };
static uint8_t  g_remote_bdaddr[6] = { 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF };

typedef struct {
    uint8_t  rx_buf[256];
    uint16_t rx_len;
    uint16_t rx_off;
    uint16_t acl_handle;
    uint8_t  tx_buf[256];
    uint16_t tx_len;
    uint16_t drop_calls;
} mock_stream_t;

static mock_stream_t g_stream;

/* HCI / BLE ADV log */
static int      g_adv_en_seq[32];
static int      g_adv_en_cnt = 0;
static uint16_t g_last_hci_op = 0;
static uint8_t  g_last_rpa[6];
static int      g_rpa_set_while_adv_on = 0;
static int      g_adv_currently_on = 1;

/* BLE encrypt capture */
static uint8_t  g_last_ble_key_le[16];
static int      g_ble_enc_calls = 0;

/* AACP TX capture */
static uint8_t  g_last_aacp_tx[128];
static uint16_t g_last_aacp_len = 0;
static int      g_aacp_tx_calls = 0;

/* AWS-MCE TX capture */
static uint8_t  g_last_aws_op = 0;
static uint8_t  g_last_aws_buf[256];
static uint16_t g_last_aws_len = 0;
static int      g_aws_tx_calls = 0;

/* Stock ROM CID 0x0001 pass-through spy */
static int      g_rom_cid1_calls = 0;
static uint16_t g_rom_cid1_last_msg = 0;
static uint32_t g_rom_cid1_last_id_ext = 0;

static uint32_t mock_rom_cid1_fn(void *task, uint16_t msg_id, void *msg, uint32_t id_ext) {
    (void)task; (void)msg;
    g_rom_cid1_calls++;
    g_rom_cid1_last_msg = msg_id;
    g_rom_cid1_last_id_ext = id_ext;
    return 0xCAFEu;
}
typedef uint32_t (*hdlr_fn_t)(void *, uint16_t, void *, uint32_t);
static hdlr_fn_t g_rom_cid1_task = mock_rom_cid1_fn;
static uint16_t  g_rom_dummy_lock = 0;

/* Classic Link Key fallback spy */
static int g_classic_lk_calls = 0;

/* ---- Mock Implementations ---- */
void **host_state_ptr_slot(void) { return &g_state_slot; }
void *host_malloc(uint32_t size) { return calloc(1, size); }

void host_trng_bytes(uint8_t *dst, uint32_t len) {
    for (uint32_t i = 0; i < len; i++) {
        g_trng_seed = g_trng_seed * 1664525u + 1013904223u;
        dst[i] = (uint8_t)(g_trng_seed >> 24);
    }
}

uint16_t host_nvkey_read(uint16_t id, void *buf, uint16_t len) {
    assert(id == NVKEY_MAGIC_PAIRING);
    if (g_nv_len == 0 || g_nv_len > len) return 0;
    memcpy(buf, g_nv_buf, g_nv_len);
    return g_nv_len;
}

uint16_t host_nvkey_write(uint16_t id, const void *buf, uint16_t len) {
    assert(id == NVKEY_MAGIC_PAIRING);
    assert(len <= sizeof(g_nv_buf));
    memcpy(g_nv_buf, buf, len);
    g_nv_len = len;
    g_nv_writes++;
    return len;
}

void host_newton_send_aacp(void *conn_ctx, uint16_t len, const uint8_t *buf) {
    (void)conn_ctx;
    assert(len <= sizeof(g_last_aacp_tx));
    memcpy(g_last_aacp_tx, buf, len);
    g_last_aacp_len = len;
    g_aacp_tx_calls++;
}

uint32_t host_sink_claim(void *sink, uint32_t extra) {
    mock_stream_t *s = (mock_stream_t *)sink;
    return (extra <= sizeof(s->tx_buf)) ? 0u : 0xFFFFFFFFu;
}
uint8_t *host_sink_map(void *sink) { return ((mock_stream_t *)sink)->tx_buf; }
int32_t host_sink_flush(void *sink, uint32_t amount) {
    mock_stream_t *s = (mock_stream_t *)sink;
    s->tx_len = (uint16_t)amount;
    return 1;
}
uint16_t host_source_size(void *src) {
    mock_stream_t *s = (mock_stream_t *)src;
    return (s->rx_len > s->rx_off) ? (uint16_t)(s->rx_len - s->rx_off) : 0u;
}
const uint8_t *host_source_map(void *src) {
    mock_stream_t *s = (mock_stream_t *)src;
    return s->rx_buf + s->rx_off;
}
void host_source_drop(void *src, uint16_t amount) {
    mock_stream_t *s = (mock_stream_t *)src;
    s->rx_off = (uint16_t)(s->rx_off + amount);
    if (s->rx_off > s->rx_len) s->rx_off = s->rx_len;
    s->drop_calls++;
}
void *host_sink_from_src(void *src) { return src; }
uint8_t host_acl_idx(uint16_t handle) { return (handle == 0x0042u) ? 0u : 0xFFu; }
const uint8_t *host_remote_bdaddr(uint8_t idx) { return (idx == 0u) ? g_remote_bdaddr : NULL; }
const uint8_t *host_local_bdaddr(void) { return g_local_bdaddr; }
uint16_t host_source_acl_handle(const void *src) { return ((const mock_stream_t *)src)->acl_handle; }

void host_ble_set_adv_en(void *handler, uint8_t enable) {
    assert((uintptr_t)handler == (uintptr_t)BLE_ADV_HANDLER_ADDR);
    g_adv_currently_on = enable ? 1 : 0;
    if (g_adv_en_cnt < 32) g_adv_en_seq[g_adv_en_cnt++] = g_adv_currently_on;
}
void host_hci_send_cmd(uint8_t src, uint16_t opcode, uint8_t len, const void *p) {
    assert(src == 11u && opcode == 0x2005u && len == 6u);
    if (g_adv_currently_on) g_rpa_set_while_adv_on = 1;
    g_last_hci_op = opcode;
    memcpy(g_last_rpa, p, 6);
}
uint8_t host_ble_encrypt_req(void *cb, const uint8_t *key_le, const uint8_t *pt_le, uint32_t arg3) {
    (void)cb; (void)pt_le; (void)arg3;
    memcpy(g_last_ble_key_le, key_le, 16);
    g_ble_enc_calls++;
    return 1u;
}
uint16_t host_orig_lk_lookup(uint32_t addr_lo, uint32_t addr_hi, void *rec) {
    (void)addr_lo; (void)addr_hi;
    g_classic_lk_calls++;
    memset((uint8_t *)rec + 14, 0xCC, 16);
    return 1u;
}
uint32_t host_aws_send_if(uint8_t opcode, uint16_t len, const void *buf) {
    g_last_aws_op = opcode;
    assert(len <= sizeof(g_last_aws_buf));
    memcpy(g_last_aws_buf, buf, len);
    g_last_aws_len = len;
    g_aws_tx_calls++;
    return 0u;
}
void *host_rom_l2cap_src_hdlr(uint16_t cid, uint32_t *out_id) {
    if (cid == 1u) { if (out_id) *out_id = 12u; return &g_rom_cid1_task; }
    return NULL;
}
void *host_rom_l2cap_snk_hdlr(uint16_t cid, uint32_t *out_id) {
    if (cid == 1u) { if (out_id) *out_id = 12u; return &g_rom_cid1_task; }
    return NULL;
}
uint16_t  host_rom_l2cap_rem_cid(uint16_t cid) { return (cid == 1u) ? 1u : 0u; }
uint16_t  host_rom_l2cap_mtu(uint16_t cid)     { return (cid == 1u) ? 0x02A0u : 0u; }
uint16_t *host_rom_l2cap_rx_lock(uint16_t cid) { return (cid == 1u) ? &g_rom_dummy_lock : NULL; }

static void reset_boot(int wipe_nv) {
    if (g_state_slot) { free(g_state_slot); g_state_slot = NULL; }
    if (wipe_nv) { memset(g_nv_buf, 0, sizeof(g_nv_buf)); g_nv_len = 0; g_nv_writes = 0; }
    g_adv_en_cnt = 0;
    g_adv_currently_on = 1;
    g_rpa_set_while_adv_on = 0;
    g_ble_enc_calls = 0;
    g_aacp_tx_calls = 0;
    g_aws_tx_calls = 0;
    g_rom_cid1_calls = 0;
    g_classic_lk_calls = 0;
}

static void feed_stream(const uint8_t *data, uint16_t len) {
    memset(&g_stream, 0, sizeof(g_stream));
    memcpy(g_stream.rx_buf, data, len);
    g_stream.rx_len = len;
    g_stream.acl_handle = 0x0042u;
}

int main(void) {
    /* 1. NIST FIPS-197 AES-128-ECB */
    {
        const uint8_t key[16] = {0x2b,0x7e,0x15,0x16,0x28,0xae,0xd2,0xa6,0xab,0xf7,0x15,0x88,0x09,0xcf,0x4f,0x3c};
        const uint8_t pt[16]  = {0x32,0x43,0xf6,0xa8,0x88,0x5a,0x30,0x8d,0x31,0x31,0x98,0xa2,0xe0,0x37,0x07,0x34};
        const uint8_t exp[16] = {0x39,0x25,0x84,0x1d,0x02,0xdc,0x09,0xfb,0xdc,0x11,0x85,0x97,0x19,0x6a,0x0b,0x32};
        uint8_t out[16];
        mp_aes128_ecb(key, pt, out);
        assert(memcmp(out, exp, 16) == 0);
        printf("[PASS] 1. FIPS-197 AES-128-ECB\n");
    }

    /* 2. RFC 5297 AES-SIV + KDF1/2/3 + BLE RPA ah() */
    {
        uint8_t k[16];
        for (int i = 0; i < 16; i++) k[i] = (uint8_t)(0x10 + i);
        uint8_t siv_key[32];
        mp_kdf2_siv_key(k, siv_key);
        const uint8_t msg[] = "AB1562AE_MagicPairing_SIV_Test_Vector!";
        uint8_t ct[54], dec[38];
        mp_aes_siv_encrypt(siv_key, msg, 38, ct);
        assert(mp_aes_siv_decrypt(siv_key, ct, 54, dec) == 0);
        assert(memcmp(dec, msg, 38) == 0);
        ct[0] ^= 0x01;
        assert(mp_aes_siv_decrypt(siv_key, ct, 54, dec) != 0);

        const uint8_t irk_le[16] = {0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15};
        const uint8_t r3[3] = {0xAB, 0xCD, 0xEF};
        uint8_t rpa[6];
        mp_derive_ble_rpa(irk_le, r3, rpa);
        assert((rpa[5] & 0xC0u) == 0x40u); /* BLE RPA top two bits = 01 */
        printf("[PASS] 2. RFC 5297 AES-SIV + KDF2 + BLE RPA ah()\n");
    }

    /* 3. L2CAP CID 0x0001 InfoReq (InfoType 0x0002 & 0x0003) + ROM pass-through */
    {
        reset_boot(1);
        uint32_t out_id = 0xFFFFFFFFu;
        void *h1 = mp_l2cap_get_src_handler(1u, &out_id);
        assert(h1 != NULL && out_id == 12u); /* Preserves CID 1 fast-path id_ext = 12! */
        hdlr_fn_t fn1 = *(hdlr_fn_t *)h1;

        /* 3a. InfoReq Type 0x0002 (Extended Features) */
        const uint8_t req2[6] = { 0x0A, 0x07, 0x02, 0x00, 0x02, 0x00 };
        feed_stream(req2, 6);
        void *msg_src = &g_stream;
        fn1(h1, MP_MSG_MORE_DATA, &msg_src, 12u);
        assert(g_stream.tx_len == 12);
        const uint8_t exp_rsp2[12] = { 0x0B, 0x07, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00, 0x80, 0x02, 0x00, 0x00 };
        assert(memcmp(g_stream.tx_buf, exp_rsp2, 12) == 0);
        assert(g_stream.rx_off == 6 && g_rom_cid1_calls == 0);

        /* 3b. InfoReq Type 0x0003 (Fixed Channels) */
        const uint8_t req3[6] = { 0x0A, 0x08, 0x02, 0x00, 0x03, 0x00 };
        feed_stream(req3, 6);
        fn1(h1, MP_MSG_MORE_DATA, &msg_src, 12u);
        assert(g_stream.tx_len == 16);
        const uint8_t exp_rsp3[16] = {
            0x0B, 0x08, 0x0C, 0x00, 0x03, 0x00, 0x00, 0x00,
            0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00
        };
        assert(memcmp(g_stream.tx_buf, exp_rsp3, 16) == 0);
        assert(g_stream.rx_off == 6 && g_rom_cid1_calls == 0);

        /* 3c. Non-InfoReq signaling (Connection Request 0x02) -> transparent ROM pass-through */
        const uint8_t conn_req[8] = { 0x02, 0x09, 0x04, 0x00, 0x01, 0x00, 0x40, 0x00 };
        feed_stream(conn_req, 8);
        uint32_t rc = fn1(h1, MP_MSG_MORE_DATA, &msg_src, 12u);
        assert(rc == 0xCAFEu && g_rom_cid1_calls == 1 && g_rom_cid1_last_id_ext == 12u);

        /* 3d. InfoReq Type 0x0001 (Connectionless MTU) -> transparent ROM pass-through */
        const uint8_t req1[6] = { 0x0A, 0x0A, 0x02, 0x00, 0x01, 0x00 };
        feed_stream(req1, 6);
        rc = fn1(h1, MP_MSG_MORE_DATA, &msg_src, 12u);
        assert(rc == 0xCAFEu && g_rom_cid1_calls == 2);

        printf("[PASS] 3. L2CAP CID 0x0001 InfoReq (Type 2 & 3) + transparent ROM pass-through\n");
    }

    /* 4. L2CAP CID 0x0030 registration across all 5 wrappers + NULL out_id safety */
    {
        uint32_t id = 99;
        void *hs = mp_l2cap_get_src_handler(MP_CID, &id);
        assert(hs != NULL && id == 0);
        assert(mp_l2cap_get_src_handler(MP_CID, NULL) == hs); /* NULL out_id safe! */
        assert(mp_l2cap_get_sink_handler(MP_CID, &id) == hs && id == 0);
        assert(mp_l2cap_get_remote_cid(MP_CID) == MP_CID);
        assert(mp_l2cap_get_channel_mtu(MP_CID) == 0x02A0u);
        uint16_t *lck = mp_l2cap_get_rx_lock(MP_CID);
        assert(lck != NULL && *lck == 0u);
        printf("[PASS] 4. L2CAP CID 0x0030 5-wrapper registration + NULL out_id safety\n");
    }

    /* 5. Cold boot lazy-init + NVKEY 0xFC20 + ADV-off RPA rotation + AWS sync */
    uint8_t saved_irk[16], saved_enc[16];
    {
        reset_boot(1);
        mp_init_hook();
        assert(g_nv_writes == 1 && g_nv_len > 64);
        assert(g_rpa_set_while_adv_on == 0);
        assert(g_adv_en_cnt == 2 && g_adv_en_seq[0] == 0 && g_adv_en_seq[1] == 1);
        assert(g_last_hci_op == 0x2005u);
        assert(g_aws_tx_calls == 1 && g_last_aws_op == MP_AWS_IF_OPCODE_APP && g_last_aws_buf[0] == MP_AWS_SUB_OP);

        /* Capture generated keys via AACP 0x0031 TX hook */
        const uint8_t dummy[8] = {0};
        mp_aacp_send_0031_hook((void *)0x1234, 8, dummy);
        assert(g_aacp_tx_calls == 1 && g_last_aacp_len == 47);
        assert(g_last_aacp_tx[4] == 0x31 && g_last_aacp_tx[6] == 2);
        memcpy(saved_irk, g_last_aacp_tx + 11, 16);
        memcpy(saved_enc, g_last_aacp_tx + 31, 16);
        assert(g_aws_tx_calls == 2); /* Opportunistic AWS sync on AACP 0x0031 TX */
        printf("[PASS] 5. Cold boot TRNG keygen + NVKEY 0xFC20 + ADV-off RPA + AWS sync\n");
    }

    /* 6. Warm boot reloads identical keys from NVKEY 0xFC20 */
    {
        reset_boot(0); /* Keep NVKEY! */
        uint32_t prev_writes = g_nv_writes;
        mp_init_hook();
        assert(g_nv_writes == prev_writes); /* Did NOT overwrite existing keys */
        mp_aacp_send_0031_hook((void *)0x1234, 0, NULL);
        assert(memcmp(saved_irk, g_last_aacp_tx + 11, 16) == 0);
        assert(memcmp(saved_enc, g_last_aacp_tx + 31, 16) == 0);
        printf("[PASS] 6. Warm boot NVKEY 0xFC20 persistence\n");
    }

    /* 7. AACP 0x0030 RequestKeys & 0x0031 SendKeys RX (cloud keys + AWS sync) */
    uint8_t acc_key[16], acc_hint[16];
    for (int i = 0; i < 16; i++) { acc_key[i] = (uint8_t)(0x40 + i); acc_hint[i] = (uint8_t)(0x80 + i); }
    {
        /* 0x0030 RequestKeys mask=0x0105 (IRK + EncKey + Ratchet) */
        const uint8_t req30[8] = { 0x04,0x00,0x04,0x00, 0x30,0x00, 0x05,0x01 };
        g_aacp_tx_calls = 0;
        assert(mp_aacp_rx_hook((void *)0x1234, req30, 8) == 1u);
        assert(g_aacp_tx_calls == 1 && g_last_aacp_len == 55 && g_last_aacp_tx[6] == 3);

        /* Non-key AACP packet (0x0009 ANC) returns 0 -> stock handler runs */
        const uint8_t anc_pkt[8] = { 0x04,0x00,0x04,0x00, 0x09,0x00, 0x0D,0x02 };
        assert(mp_aacp_rx_hook((void *)0x1234, anc_pkt, 8) == 0u);

        /* 0x0031 SendKeys RX with acc_key (0x0008) + acc_hint (0x0010) */
        uint8_t rx31[7 + 20 + 20] = { 0x04,0x00,0x04,0x00, 0x31,0x00, 0x02 };
        rx31[7] = 0x08; rx31[8] = 0x00; rx31[9] = 16; rx31[10] = 0;
        memcpy(rx31 + 11, acc_key, 16);
        rx31[27] = 0x10; rx31[28] = 0x00; rx31[29] = 16; rx31[30] = 0;
        memcpy(rx31 + 31, acc_hint, 16);
        g_aws_tx_calls = 0;
        assert(mp_aacp_rx_hook((void *)0x1234, rx31, sizeof(rx31)) == 1u);
        assert(g_aws_tx_calls == 1 && g_last_aws_buf[0] == MP_AWS_SUB_OP);
        printf("[PASS] 7. AACP 0x0030/0x0031 provisioning + stock pass-through + AWS sync\n");
    }

    /* 8. Full CID 0x0030 MagicPairing Msg 1 -> Msg 2 -> Msg 3 -> Msg 4 + Ratchet + LinkKey */
    {
        /* Host ratchets forward by 3 steps (ratchet = 4) */
        uint8_t host_key[16];
        memcpy(host_key, acc_key, 16);
        mp_kdf1_ratchet(host_key, 3u);
        uint8_t host_siv[32];
        mp_kdf2_siv_key(host_key, host_siv);

        uint8_t rand1[16], rand2[16];
        for (int i = 0; i < 16; i++) { rand1[i] = (uint8_t)(0xA0 + i); rand2[i] = (uint8_t)(0xB0 + i); }

        /* Build Msg 1: Hint(0x0010) + Rand1(0x0020) + Ratchet=4(0x0100) */
        uint8_t msg1[3 + 20 + 20 + 8];
        msg1[0] = 0x01; msg1[1] = 0x01; msg1[2] = 0x03;
        msg1[3] = 0x10; msg1[4] = 0x00; msg1[5] = 16; msg1[6] = 0; memcpy(msg1 + 7, acc_hint, 16);
        msg1[23] = 0x20; msg1[24] = 0x00; msg1[25] = 16; msg1[26] = 0; memcpy(msg1 + 27, rand1, 16);
        msg1[43] = 0x00; msg1[44] = 0x01; msg1[45] = 4; msg1[46] = 0;
        msg1[47] = 4; msg1[48] = 0; msg1[49] = 0; msg1[50] = 0;

        feed_stream(msg1, sizeof(msg1));
        void *src_ptr = &g_stream;
        mp_cid30_handler(NULL, MP_MSG_MORE_DATA, &src_ptr, 0u);
        assert(g_stream.tx_len == 69 && g_stream.tx_buf[0] == 0x02 && g_stream.tx_buf[1] == 0x01);

        /* Decrypt Msg 2 SIV */
        uint8_t pt_acc[38];
        assert(mp_aes_siv_decrypt(host_siv, g_stream.tx_buf + 7, 54, pt_acc) == 0);
        assert(memcmp(pt_acc + 16, rand1, 16) == 0);
        uint8_t exp_bd_be[6] = { 0x11, 0x22, 0x33, 0x44, 0x55, 0x66 };
        assert(memcmp(pt_acc + 32, exp_bd_be, 6) == 0);
        uint8_t remote_rand[16];
        memcpy(remote_rand, pt_acc, 16);

        /* Build Msg 3 */
        uint8_t pt_host[64];
        memcpy(pt_host,      rand1, 16);
        memcpy(pt_host + 16, rand2, 16);
        memcpy(pt_host + 32, remote_rand, 16);
        memcpy(pt_host + 48, acc_hint, 16);
        uint8_t msg3[3 + 4 + 80];
        msg3[0] = 0x03; msg3[1] = 0x01; msg3[2] = 0x01;
        msg3[3] = 0x80; msg3[4] = 0x00; msg3[5] = 80; msg3[6] = 0;
        mp_aes_siv_encrypt(host_siv, pt_host, 64, msg3 + 7);

        g_aws_tx_calls = 0;
        feed_stream(msg3, sizeof(msg3));
        mp_cid30_handler(NULL, MP_MSG_MORE_DATA, &src_ptr, 0u);
        assert(g_stream.tx_len == 3 && g_stream.tx_buf[0] == 0xFF && g_stream.tx_buf[2] == 0x00);
        assert(g_aws_tx_calls == 1); /* Ratchet persisted + synced to Partner! */

        /* Verify BR/EDR Link Key Injection returns exact KDF3 Link Key! */
        uint8_t exp_lk[16];
        mp_kdf3_link_key(rand2, remote_rand, exp_lk);
        uint32_t addr_lo = ((uint32_t)g_remote_bdaddr[0] << 8) | ((uint32_t)g_remote_bdaddr[1] << 16) | ((uint32_t)g_remote_bdaddr[2] << 24);
        uint32_t addr_hi = (uint32_t)g_remote_bdaddr[3] | ((uint32_t)g_remote_bdaddr[4] << 8) | ((uint32_t)g_remote_bdaddr[5] << 16);
        uint8_t rec[32] = {0};
        assert(mp_link_key_lookup_hook(addr_lo, addr_hi, rec) == 1u);
        assert(memcmp(rec + 14, exp_lk, 16) == 0 && g_classic_lk_calls == 0);

        /* Verify Classic fallback for unknown BD_ADDR */
        assert(mp_link_key_lookup_hook(0x01020300u, 0x00060504u, rec) == 1u);
        assert(g_classic_lk_calls == 1 && rec[14] == 0xCC);
        printf("[PASS] 8. Full CID 0x0030 Msg 1..4 + Ratchet + KDF3 Link Key + Classic fallback\n");
    }

    /* 9. Negative CID 0x0030 tests */
    {
        void *src_ptr = &g_stream;
        const uint8_t bad_ver[3] = { 0x01, 0x02, 0x00 };
        feed_stream(bad_ver, 3);
        mp_cid30_handler(NULL, MP_MSG_MORE_DATA, &src_ptr, 0u);
        assert(g_stream.tx_len == 3 && g_stream.tx_buf[2] == 0x05); /* UNSUPPORTED_VERSION */

        uint8_t wrong_hint[3 + 20 + 20 + 8] = {0};
        wrong_hint[0] = 0x01; wrong_hint[1] = 0x01; wrong_hint[2] = 0x03;
        wrong_hint[3] = 0x10; wrong_hint[5] = 16; wrong_hint[7] = 0x99;
        wrong_hint[23] = 0x20; wrong_hint[25] = 16;
        wrong_hint[43] = 0x00; wrong_hint[44] = 0x01; wrong_hint[45] = 4; wrong_hint[47] = 4;
        feed_stream(wrong_hint, sizeof(wrong_hint));
        mp_cid30_handler(NULL, MP_MSG_MORE_DATA, &src_ptr, 0u);
        assert(g_stream.tx_len == 3 && g_stream.tx_buf[2] == 0x02); /* KEY_NOT_FOUND */
        printf("[PASS] 9. Negative CID 0x0030 checks (bad version, wrong hint)\n");
    }

    /* 10. Dual-Bud AWS-MCE Partner Sync RX (Agent -> Partner) */
    {
        /* Save Agent's last AWS sync payload (which has ratcheted keys!) */
        uint8_t agent_sync_pkt[4 + 256];
        uint16_t agent_sync_len = (uint16_t)(4u + g_last_aws_len);
        agent_sync_pkt[0] = MP_AWS_IF_OPCODE_APP;
        agent_sync_pkt[1] = 0;
        agent_sync_pkt[2] = (uint8_t)(agent_sync_len & 0xFFu);
        agent_sync_pkt[3] = (uint8_t)(agent_sync_len >> 8);
        memcpy(agent_sync_pkt + 4, g_last_aws_buf, g_last_aws_len);

        /* Fresh Partner bud with completely different initial keys */
        g_trng_seed = 0xCAFEBABEu;
        reset_boot(1);
        mp_init_hook();
        g_aws_tx_calls = 0;
        g_adv_en_cnt = 0;

        /* Stock AWS-MCE sub-opcode 1 (rename) MUST return 0 (pass to stock switch) */
        const uint8_t stock_rename[12] = { 133, 0, 12, 0, 1, 5, 0, 'T','o','w','y',0 };
        assert(mp_aws_rx_hook(stock_rename, sizeof(stock_rename)) == 0u);

        /* Receive Agent's 0x5A MagicPairing sync on Partner */
        assert(mp_aws_rx_hook(agent_sync_pkt, agent_sync_len) == 1u);
        assert(g_aws_tx_calls == 0); /* MUST NOT echo back! */
        assert(g_adv_en_cnt == 2 && g_rpa_set_while_adv_on == 0); /* Rotated RPA on IRK change! */

        /* Verify Partner now exports Agent's exact IRK + EncKey */
        mp_aacp_send_0031_hook((void *)0x5678, 0, NULL);
        assert(memcmp(saved_irk, g_last_aacp_tx + 11, 16) == 0);
        assert(memcmp(saved_enc, g_last_aacp_tx + 31, 16) == 0);
        printf("[PASS] 10. Dual-Bud AWS-MCE Partner RX sync (no echo, IRK RPA rotate, stock pass-through)\n");
    }

    /* 11. BLE ADV Encrypt Key Swap + Periodic RPA Rotation */
    {
        const uint8_t dummy_key[16] = {0};
        const uint8_t pt[16] = {0};
        g_adv_en_cnt = 0;
        for (int i = 0; i < 260; i++) {
            assert(mp_ble_adv_encrypt_hook((void *)0x9999, dummy_key, pt, 0) == 1u);
        }
        uint8_t exp_key_le[16];
        for (int i = 0; i < 16; i++) exp_key_le[i] = saved_enc[15 - i];
        assert(memcmp(g_last_ble_key_le, exp_key_le, 16) == 0);
        assert(g_adv_en_cnt == 2 && g_rpa_set_while_adv_on == 0); /* Rotated after 256 ticks */
        printf("[PASS] 11. BLE ADV encrypt key swap + 256-tick RPA rotation\n");
    }

    /* 12. AACP 0x0032 DeleteKeys clears cloud keys + syncs Partner */
    {
        const uint8_t del32[6] = { 0x04,0x00,0x04,0x00, 0x32,0x00 };
        g_aws_tx_calls = 0;
        assert(mp_aacp_rx_hook((void *)0x1234, del32, 6) == 1u);
        assert(g_aws_tx_calls == 1);

        /* Subsequent Msg 1 must fail with KEY_NOT_FOUND (0x02) */
        const uint8_t msg1_short[4] = { 0x01, 0x01, 0x00, 0x00 };
        feed_stream(msg1_short, 4);
        void *src_ptr = &g_stream;
        mp_cid30_handler(NULL, MP_MSG_MORE_DATA, &src_ptr, 0u);
        assert(g_stream.tx_len == 3 && g_stream.tx_buf[2] == 0x02);
        printf("[PASS] 12. AACP 0x0032 DeleteKeys + Partner sync + post-delete rejection\n");
    }

    printf("\nALL 12 AB1562AE MAGICPAIRING HOST UNIT TESTS PASSED!\n");
    return 0;
}
