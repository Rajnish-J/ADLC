// Temporary: data source switch. What the person chose in the header.
import 'server-only'
import { cookies } from 'next/headers.js'
import { DATA_SOURCE_COOKIE, parseDataSource, type DataSource } from '../lib/dataSource.ts'

export const getDataSource = async (): Promise<DataSource> =>
  parseDataSource((await cookies()).get(DATA_SOURCE_COOKIE)?.value)
