import { IsString, IsUUID, Length } from "class-validator";

export class SendAmrMessageDto {
  @IsUUID()
  chat!: string;

  @IsString()
  @Length(1, 1000)
  text!: string;
}
