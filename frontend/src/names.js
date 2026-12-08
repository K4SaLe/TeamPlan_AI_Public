export const accountName = user => user?.display_name?.trim() || user?.username || '이름 미설정';
export const kakaoLabel = user => '카톡 이름 ' + (user?.kakao_name || '미설정');
export function projectName(user){
  const account=accountName(user);
  const alias=user?.kakao_name?.trim();
  return alias && alias.replace(/\s+/g,' ').normalize('NFC')!==account.replace(/\s+/g,' ').normalize('NFC')
    ? `${account}(${alias})` : account;
}
