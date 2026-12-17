#ifndef AIROHA_TARGETS_H
#define AIROHA_TARGETS_H

#include <stdint.h>
#include <stddef.h>

/* ============================================================================
 * Verified Airoha AB1571AM CM4 Flash Symbols for:
 *   - TARGET_865: AirPods Pro 3 V7 TB (V310.1.865.10)
 *   - TARGET_705: AirPods Pro 2 V5.3 TB (V310.1.705.59)
 *   - TARGET_605 / TARGET_S605: AirPods 4 V3 TB (V310.1.605.27)
 * ============================================================================ */

#if defined(TARGET_705)
  #define L2CAP_EDR_USER_LIST_ADDR  0x1424102Au
  #define BLE_ADV_PAYLOAD_BUF_ADDR  0x14208513u
  #define STOCK_ENC_KEY_FLASH_ADDR  0x0830FEC6u

  #define ADDR_AES_ENCRYPT          0x081FC59Cu
  #define ADDR_GEN_RANDOM           0x081FC4DCu
  #define ADDR_NVKEY_READ           0x081E63D8u
  #define ADDR_NVKEY_WRITE          0x081E6404u
  #define ADDR_MALLOC               0x08301528u
  #define ADDR_GET_LOCAL_BDADDR     0x08273BF0u
  #define ADDR_FIND_ACL_HANDLE      0x082714ECu
  #define ADDR_BT_ALLOC_PKT         0x0827DD68u
  #define ADDR_L2CAP_SEND_FIXED     0x08276C2Cu
  #define ADDR_L2CAP_WRITE_U32LE    0x0827DDB4u
  #define ADDR_NEWTON_SEND_AACP     0x08256A08u
  #define ADDR_NEWTON_SUB_INIT      0x0825A720u
  #define ADDR_ORIG_GET_LINK_KEY    0x0821E64Cu
  #define ADDR_AWS_SYNC_SEND        0x08256E5Cu
  #define ADDR_BLE_SET_RAND_ADDR    0x0826FF54u

  #define ADDR_AACP_FREE_EXIT       0x082573CCu
  #define ADDR_AACP_UNK_RESUME      0x0825752Au
  #define ADDR_AACP_UNK_FMT         0x060B6DCAu
  #define ADDR_AWS_RX_RESUME        0x08258520u

  /* v1.7.0 additions (S705 stock V310.1.705.59, verified by disassembly) */
  #define ADDR_AWS_LINK_STATE       0x08258DE0u /* returns (*(0x1423AE24))[+0x0E] or 0; aws_sync_send sends (and frees) only when it is 1 */
  #define ADDR_ORIG_GAP_EVENT_CB    0x0821E72Cu /* stock GAP app-event callback (registered from literal 0x0821E700) */
  #define ADDR_NVKEY_LEN            0x081E646Cu /* (id, &len) -> 0 and the stored length; 44 stock callers use it before reading */
  #define ADDR_DEVINFO_LOAD         0x08258924u /* stock accessory-info record loader (FB00..FB24); only caller the bl at 0x08259914 */
  #define DEVINFO_REC_ADDR          0x1423ADE5u /* 0x3E-byte record: +0 FB00(1), +1 FB01(12), +0xD FB17(12), +0x19 FB18(12), +0x25 FB02(5), +0x2A FB07(10), +0x34 FB19(8), +0x3C FB24(2) */
  #define DEVINFO_LOADED_ADDR       0x1423ADE4u /* set to 1 by the loader only when all eight NVKEYs were read */
  #define DEVINFO_FIELDS_INIT \
      {0xFB01u, 0x01u, 12u}, {0xFB17u, 0x0Du, 12u}, {0xFB18u, 0x19u, 12u}, {0xFB02u, 0x25u, 5u}, \
      {0xFB07u, 0x2Au, 10u}, {0xFB19u, 0x34u, 8u},  {0xFB24u, 0x3Cu, 2u}

  /* item V */
  #define ADDR_IS_MAC               0x082565F8u /* stock (addr) -> 1 if the host's DI VendorID is 0x004C and ProductID is 0x4A00..0x4AFF; only caller 0x082567B2 */
  #define ADDR_REMOTE_COD           0x0821F8F0u /* stock (addr) -> host Class of Device from the device-manager RAM record, 0 if none */
  #define ADDR_REMOTE_PNP           0x0821F934u /* stock (addr, out[3]) -> 0 and {ProductID, VendorID, 0} (u16 LE) from the host's DI record */

  /* item S (swipe volume for hosts without a stock link key) */
  #define ADDR_BDB_FIND             0x0821ECE8u /* stock (addr, type, out or NULL) -> 0 when the slot for addr has `type` set in its mask */
  #define ADDR_VOL_REC_READ         0x08218F48u /* stock (addr, rec, len) -> 1 and the 12-byte volume record (type-2 record +0x20), 0 if no type-2 record */
  #define ADDR_VOL_DEFAULT          0x08219188u /* stock (flag) -> default A2DP level: 13 if flag, else 15 */
  #define ADDR_VOL_MAX              0x08225E4Cu /* stock () -> highest A2DP level (15); the gesture's own clamp */
  #define ADDR_VOL_PINNED           0x08256778u /* stock (addr, 0) -> 1 when that host's audio gain is pinned at 0 dB */

  /* C1 (Charging Case Sounds) is 865-only and off by default. */
  #ifndef MP_NO_C1
    #define MP_NO_C1 1
  #endif
#elif defined(TARGET_605) || defined(TARGET_S605)
  #define L2CAP_EDR_USER_LIST_ADDR  0x1424100Au
  #define BLE_ADV_PAYLOAD_BUF_ADDR  0x14207F13u
  #define STOCK_ENC_KEY_FLASH_ADDR  0x08313DE2u

  #define ADDR_AES_ENCRYPT          0x081FD0BCu
  #define ADDR_GEN_RANDOM           0x081FCFFCu
  #define ADDR_NVKEY_READ           0x081E6418u
  #define ADDR_NVKEY_WRITE          0x081E6444u
  #define ADDR_MALLOC               0x083055A8u
  #define ADDR_GET_LOCAL_BDADDR     0x08275D50u
  #define ADDR_FIND_ACL_HANDLE      0x0827364Cu
  #define ADDR_BT_ALLOC_PKT         0x0827FEC8u
  #define ADDR_L2CAP_SEND_FIXED     0x08278D8Cu
  #define ADDR_L2CAP_WRITE_U32LE    0x0827FF14u
  #define ADDR_NEWTON_SEND_AACP     0x08258A70u
  #define ADDR_NEWTON_SUB_INIT      0x0825C87Cu
  #define ADDR_ORIG_GET_LINK_KEY    0x0821F16Cu
  #define ADDR_AWS_SYNC_SEND        0x08258EC4u
  #define ADDR_BLE_SET_RAND_ADDR    0x082720B4u

  #define ADDR_AACP_FREE_EXIT       0x08259434u
  #define ADDR_AACP_UNK_RESUME      0x08259594u
  #define ADDR_AACP_UNK_FMT         0x060B8E18u
  #define ADDR_AWS_RX_RESUME        0x0825A564u

  /* v1.7.0 target-specific hooks are not yet mapped for S605; disable by default so
   * plain -DTARGET_605 builds cleanly without extra MP_NO_* flags. */
  #ifndef MP_NO_B2
    #define MP_NO_B2 1
  #endif
  #ifndef MP_NO_B4
    #define MP_NO_B4 1
  #endif
  #ifndef MP_NO_C1
    #define MP_NO_C1 1
  #endif
  #ifndef MP_NO_DI
    #define MP_NO_DI 1
  #endif
  #ifndef MP_NO_V
    #define MP_NO_V 1
  #endif
  #ifndef MP_NO_S
    #define MP_NO_S 1
  #endif
#else /* TARGET_865 */
  #define L2CAP_EDR_USER_LIST_ADDR  0x1424150Eu
  #define BLE_ADV_PAYLOAD_BUF_ADDR  0x14208183u
  #define STOCK_ENC_KEY_FLASH_ADDR  0x08317FCAu

  #define ADDR_AES_ENCRYPT          0x081FC5BCu
  #define ADDR_GEN_RANDOM           0x081FC4FCu
  #define ADDR_NVKEY_READ           0x081E63E0u
  #define ADDR_NVKEY_WRITE          0x081E640Cu
  #define ADDR_MALLOC               0x083096B0u
  #define ADDR_GET_LOCAL_BDADDR     0x08277978u
  #define ADDR_FIND_ACL_HANDLE      0x08275274u
  #define ADDR_BT_ALLOC_PKT         0x08281AF0u
  #define ADDR_L2CAP_SEND_FIXED     0x0827A9B4u
  #define ADDR_L2CAP_WRITE_U32LE    0x08281B3Cu
  #define ADDR_NEWTON_SEND_AACP     0x08259EF4u
  #define ADDR_NEWTON_SUB_INIT      0x0825E02Cu
  #define ADDR_ORIG_GET_LINK_KEY    0x0821E66Cu
  #define ADDR_AWS_SYNC_SEND        0x0825A348u
  #define ADDR_BLE_SET_RAND_ADDR    0x08273CDCu

  #define ADDR_AACP_FREE_EXIT       0x0825A90Cu
  #define ADDR_AACP_UNK_RESUME      0x0825AA76u
  #define ADDR_AACP_UNK_FMT         0x060B72E4u
  #define ADDR_AWS_RX_RESUME        0x0825BAE4u

  /* v1.7.0 additions (S865 stock V310.1.865.10, verified by disassembly) */
  #define ADDR_AWS_LINK_STATE       0x0825C3ACu /* returns (*(0x1423B2E8))[+0x0E] or 0; aws_sync_send sends (and frees) only when it is 1 */
  #define ADDR_AACP_POST_REG        0x0825C210u /* stock post-handshake routine (reads NVKEY F203, sends info packet), called at 0x0825AA46 */
  #define ADDR_AACP_UNK_CTRL_RESUME 0x0825AB0Au /* AACP 0x0009 unknown control-ID path, after the 4 displaced bytes at 0x0825AB06 */
  #define ADDR_AACP_UNK_CTRL_FMT    0x060B71EDu /* literal loaded by the displaced `ldr r1,[pc,#0xc4]` (pool 0x0825ABCC) */
  #define ADDR_ORIG_GAP_EVENT_CB    0x0821E74Cu /* stock GAP app-event callback (registered from literal 0x0821E720) */
  #define ADDR_NVKEY_LEN            0x081E6474u /* (id, &len) -> 0 and the stored length; 43 stock callers use it before reading */
  #define ADDR_DEVINFO_LOAD         0x0825BF00u /* stock accessory-info record loader (FB00..FB24); only caller the bl at 0x0825CEF8 */
  #define DEVINFO_REC_ADDR          0x1423B29Du /* 0x4A-byte record: +0 FB00 mode, +1 FB01, +0xD FB17, +0x1F FB18, +0x31 FB02, +0x36 FB07, +0x40 FB19, +0x48 FB24 */
  #define DEVINFO_LOADED_ADDR       0x1423B29Cu /* set to 1 by the loader only when all eight NVKEYs were read */
  #define DEVINFO_FIELDS_INIT \
      {0xFB01u, 0x01u, 12u}, {0xFB17u, 0x0Du, 18u}, {0xFB18u, 0x1Fu, 18u}, {0xFB02u, 0x31u, 5u}, \
      {0xFB07u, 0x36u, 10u}, {0xFB19u, 0x40u, 8u},  {0xFB24u, 0x48u, 2u}

  /* item V */
  #define ADDR_IS_MAC               0x08259AE4u /* stock (addr) -> 1 if the host's DI VendorID is 0x004C and ProductID is 0x4A00..0x4AFF; only caller 0x08259C9E */
  #define ADDR_REMOTE_COD           0x0821F910u /* stock (addr) -> host Class of Device from the device-manager RAM record (set only from an HCI Connection Request), 0 if none */
  #define ADDR_REMOTE_PNP           0x0821F954u /* stock (addr, out[3]) -> 0 and {ProductID, VendorID, 0} (u16 LE) from the host's DI record; is_mac's own source */

  /* item S (swipe volume for hosts without a stock link key) */
  #define ADDR_BDB_FIND             0x0821ED08u /* stock (addr, type, out or NULL) -> 0 when the slot for addr has `type` set in its mask */
  #define ADDR_VOL_REC_READ         0x08218F68u /* stock (addr, rec, len) -> 1 and the 12-byte volume record (type-2 record +0x20), 0 if no type-2 record */
  #define ADDR_VOL_DEFAULT          0x082191A8u /* stock (flag) -> default A2DP level: 0x142352B4 (13) if flag (host registered for volume events), else 0x142352B5 (15) */
  #define ADDR_VOL_MAX              0x08225E6Cu /* stock () -> highest A2DP level (15); the gesture's own clamp */
  #define ADDR_VOL_PINNED           0x08259C64u /* stock (addr, 0) -> 1 when that host's audio gain is pinned at 0 dB */
#endif

#define GAP_EVT_LINK_KEY_STORE 0x10000107u /* stock GAP event: key_type != 0xFF -> stores the new key */

#define NVKEY_MAGIC_PAIRING 0xFC20u /* Verified unused NVKEY ID in both 865 & 705 */
#define MP_CID              0x0030u /* Apple MagicPairing Fixed Channel */
#define MP_AWS_EVENT_ID     0x5Au   /* Custom AWS Partner sync event ID */

typedef struct {
    uint8_t *buffer;
    uint32_t length;
} bt_os_layer_aes_buffer_t;

typedef struct __attribute__((packed)) {
    void     *next;
    uint16_t  cid;
    void     *cb; /* Thumb pointer (addr | 1) */
} bt_l2cap_fixed_node_t;

typedef struct __attribute__((packed)) {
    uint16_t  handle;
    uint16_t  cid;
    uint8_t  *payload;
    uint16_t  length;
} bt_l2cap_fixed_ind_t;

typedef struct __attribute__((packed)) {
    uint8_t address[6];  /* Remote BD_ADDR (LSB-first) */
    uint8_t key[16];     /* 16-byte BR/EDR Link Key */
    uint8_t key_type;    /* 0x05 = Authenticated Combination Key; 0xFF = invalid */
    uint8_t pad;
} bt_gap_link_key_ind_t;

typedef void bt_acl_t; /* conn + 0x16 = uint16 handle, conn + 0x23 = uint8 remote_bdaddr[6] */

static inline uint8_t *bt_acl_remote_addr(bt_acl_t *conn) {
    return ((uint8_t *)conn) + 0x23;
}

#define FN_THUMB(ret, addr, ...) ((ret (*)(__VA_ARGS__))((uintptr_t)(addr) | 1u))

#define fw_aes_encrypt       FN_THUMB(void,     ADDR_AES_ENCRYPT,       bt_os_layer_aes_buffer_t *, bt_os_layer_aes_buffer_t *, bt_os_layer_aes_buffer_t *)
#define fw_gen_random        FN_THUMB(void,     ADDR_GEN_RANDOM,        uint8_t *, uint32_t)
#define fw_nvkey_read        FN_THUMB(int32_t,  ADDR_NVKEY_READ,        uint16_t, uint8_t *, uint32_t *)
#define fw_nvkey_write       FN_THUMB(int32_t,  ADDR_NVKEY_WRITE,       uint16_t, const uint8_t *, uint32_t)
#define fw_malloc            FN_THUMB(void *,   ADDR_MALLOC,            uint32_t)
#define fw_get_local_bdaddr  FN_THUMB(const uint8_t *, ADDR_GET_LOCAL_BDADDR, void)
#define fw_find_acl_handle   FN_THUMB(bt_acl_t *, ADDR_FIND_ACL_HANDLE, uint16_t)
#define fw_bt_alloc_pkt      FN_THUMB(uint8_t *, ADDR_BT_ALLOC_PKT,     uint8_t, uint16_t)
#define fw_l2cap_send_fixed  FN_THUMB(int32_t,  ADDR_L2CAP_SEND_FIXED,  bt_acl_t *, uint16_t, uint8_t *, uint16_t, uint8_t)
#define fw_l2cap_write_u32le FN_THUMB(void,     ADDR_L2CAP_WRITE_U32LE, uint8_t *, uint32_t)
#define fw_newton_send_aacp  FN_THUMB(void,     ADDR_NEWTON_SEND_AACP,  uint8_t, const uint8_t *, uint16_t)
#define fw_newton_sub_init   FN_THUMB(void,     ADDR_NEWTON_SUB_INIT,   void)
#define fw_orig_get_link_key FN_THUMB(void,     ADDR_ORIG_GET_LINK_KEY, bt_gap_link_key_ind_t *)
#define fw_aws_sync_send     FN_THUMB(void,     ADDR_AWS_SYNC_SEND,     uint8_t, const void *, uint16_t)
#define fw_ble_set_rand_addr FN_THUMB(void,     ADDR_BLE_SET_RAND_ADDR, const uint8_t *)
#define fw_aws_link_state    FN_THUMB(uint32_t, ADDR_AWS_LINK_STATE,    void)
#define fw_aacp_post_reg     FN_THUMB(void,     ADDR_AACP_POST_REG,     uint8_t)
#define fw_orig_gap_event_cb FN_THUMB(uint32_t, ADDR_ORIG_GAP_EVENT_CB, uint32_t, uint32_t, void *)
#define fw_nvkey_len         FN_THUMB(int32_t,  ADDR_NVKEY_LEN,         uint16_t, uint32_t *)
#define fw_devinfo_load      FN_THUMB(void,     ADDR_DEVINFO_LOAD,      void *)
#define fw_is_mac            FN_THUMB(uint32_t, ADDR_IS_MAC,            const uint8_t *)
#define fw_remote_cod        FN_THUMB(uint32_t, ADDR_REMOTE_COD,        const uint8_t *)
#define fw_remote_pnp        FN_THUMB(uint32_t, ADDR_REMOTE_PNP,        const uint8_t *, uint16_t *)
#define fw_bdb_find          FN_THUMB(uint32_t, ADDR_BDB_FIND,          const uint8_t *, uint32_t, void *)
#define fw_vol_rec_read      FN_THUMB(uint32_t, ADDR_VOL_REC_READ,      const uint8_t *, uint8_t *, uint32_t)
#define fw_vol_default       FN_THUMB(uint32_t, ADDR_VOL_DEFAULT,       uint32_t)
#define fw_vol_max           FN_THUMB(uint32_t, ADDR_VOL_MAX,           void)
#define fw_vol_pinned        FN_THUMB(uint32_t, ADDR_VOL_PINNED,        const uint8_t *, uint32_t)

/* Crypto primitives in siv_crypto.c */
void mp_memcpy(void *dst, const void *src, size_t n);
void mp_memset(void *dst, uint8_t val, size_t n);
int  mp_memcmp(const void *a, const void *b, size_t n);
int  mp_is_all_zero(const uint8_t *buf, size_t n);

void mp_aes128_ecb(const uint8_t key[16], const uint8_t in[16], uint8_t out[16]);
void mp_kdf1_ratchet(uint8_t key[16], uint32_t steps);
void mp_kdf2_siv_key(const uint8_t acc_key[16], uint8_t siv_key[32]);
void mp_kdf3_link_key(const uint8_t local_rand2[16], const uint8_t remote_rand[16], uint8_t link_key[16]);
void mp_derive_ble_rpa(const uint8_t irk_le[16], const uint8_t rand3[3], uint8_t rpa_le[6]);

void mp_aes_siv_encrypt(const uint8_t siv_key[32], const uint8_t *pt, size_t pt_len, uint8_t *out_siv_ct);
int  mp_aes_siv_decrypt(const uint8_t siv_key[32], const uint8_t *siv_ct, size_t siv_ct_len, uint8_t *out_pt);

#endif /* AIROHA_TARGETS_H */
