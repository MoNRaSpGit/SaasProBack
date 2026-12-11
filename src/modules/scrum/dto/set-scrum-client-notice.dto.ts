import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { NOTICE_APPS, NOTICE_KINDS, type NoticeAppKey, type NoticeKind } from "../../notices/notices.service";

export class SetScrumClientNoticeDto {
  @IsIn([...NOTICE_APPS])
  appKey!: NoticeAppKey;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  appUsername!: string;

  @IsBoolean()
  active!: boolean;

  @IsOptional()
  @IsIn([...NOTICE_KINDS])
  kind?: NoticeKind;
}
