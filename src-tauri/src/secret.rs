//! API Key 的本地保护：Windows DPAPI（当前用户）。
//! 只加密落盘的那份字符串，密钥由系统账户绑定，换用户或换机器无法解密。

use base64::Engine;

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB,
    };

    const UI_FORBIDDEN: u32 = 0x1;

    fn to_blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        }
    }

    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if out.pbData.is_null() || out.cbData == 0 {
            return Vec::new();
        }
        let bytes =
            unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
        unsafe {
            LocalFree(out.pbData as *mut core::ffi::c_void);
        }
        bytes
    }

    pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
        if data.is_empty() {
            return Ok(Vec::new());
        }
        let input = to_blob(data);
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("SECRET_PROTECT_FAILED".into());
        }
        Ok(take(output))
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
        if data.is_empty() {
            return Ok(Vec::new());
        }
        let input = to_blob(data);
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("SECRET_UNPROTECT_FAILED".into());
        }
        Ok(take(output))
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn protect(_data: &[u8]) -> Result<Vec<u8>, String> {
        Err("SECRET_UNSUPPORTED".into())
    }

    pub fn unprotect(_data: &[u8]) -> Result<Vec<u8>, String> {
        Err("SECRET_UNSUPPORTED".into())
    }
}

#[tauri::command]
pub fn secret_encrypt(text: String) -> Result<String, String> {
    let data = imp::protect(text.as_bytes())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(data))
}

#[tauri::command]
pub fn secret_decrypt(blob: String) -> Result<String, String> {
    let data = base64::engine::general_purpose::STANDARD
        .decode(blob.trim())
        .map_err(|error| format!("SECRET_BASE64: {error}"))?;
    let plain = imp::unprotect(&data)?;
    String::from_utf8(plain).map_err(|error| format!("SECRET_UTF8: {error}"))
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn encrypts_and_decrypts_with_dpapi() {
        let plain = "sk-test-中文-key";
        let encrypted = super::secret_encrypt(plain.to_string()).expect("encrypt");
        assert_ne!(encrypted, plain);
        let decrypted = super::secret_decrypt(encrypted).expect("decrypt");
        assert_eq!(decrypted, plain);
    }

    #[test]
    fn rejects_garbage_ciphertext() {
        assert!(super::secret_decrypt("bm90LWEtZHBhcGktYmxvYg==".into()).is_err());
    }
}
