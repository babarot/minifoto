import { Link } from 'react-router'
import { words } from '@/messages'
import { Header, Title } from '@/ui/Header'
import styles from './CollectionPage.module.css'

export function CollectionPage() {
  return (
    <>
      <Header>
        <Title title={words.collections} />
      </Header>
      <div className={styles.page}>
        <Link to="/map">{words.map}</Link>
      </div>
    </>
  )
}
